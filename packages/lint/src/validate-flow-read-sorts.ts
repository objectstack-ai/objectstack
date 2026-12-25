// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Author-time check of a `get_record` node's `sort`: each entry names a field
// of the object the node reads, and one the read can be ordered by. The
// flow-node sibling of `validate-sortable-fields.ts` (a view's or a page's
// sort) and, on the same node family, of `validate-flow-node-writes.ts`.
//
// ─── Why the save refuses it: the run does not ──────────────────────────────
//
// A view's sort goes through the REST list door, which answers an unknown name
// `400 INVALID_SORT`. A flow's does not: the node hands `sort` to the data
// engine as `orderBy`. The engine refuses a sort by a field computed on read,
// by an internal field and, for a run as the user, by a secret or password
// field and by a field that user may not read; the step then fails the run. A
// name the object does not have is not among them. Measured through the real
// AutomationEngine, the real node, the real engine and driver-sql on
// better-sqlite3:
//
//   sort by a name the object lacks   asc = desc, every row, the run succeeds
//   sort by a `formula` field         the read is refused, the run fails
//   sort by a stored field            asc is the reverse of desc
//
// The first is the case worth a gate: the statement is retried without its
// ORDER BY, so a loop visits the rows in the order the author wrote the sort
// to avoid, `limit` keeps an arbitrary few of them, a single-record read
// returns an arbitrary one, and the run log says success. Nothing after the
// save would tell the author.
//
// An entry that is not one field name (`product.name`, a blank) is the config
// contract's to refuse (`GetRecordConfigSchema`), at the same doors and by the
// node before it reads, whatever the object. It is not reported twice here.
//
// ─── What is not refused ────────────────────────────────────────────────────
//
// A field that declares `sortable: false`. That key says what the platform
// OFFERS: the list header, the Sort picker and the Data API. The engine does
// not read it, so a flow, which calls the engine, sorts by the stored column
// as written.
//
// Skipped, as the rest of the field-existence family skips them: a templated
// object name, an object this stack does not define (another package's), an
// object that declares no field map (its columns are introspected), and, for
// the formula question only, a field two packages define at one priority
// (which definition wins is registration order, which a stack does not state).
//
// Wired via REFERENCE_INTEGRITY_RULES (it resolves a field NAME written in
// metadata against what the stack declares), so `os validate`, `os lint`,
// `os compile` and the runtime publish door for a flow all report it.

import { FieldSchema, isVirtualSearchField } from '@objectstack/spec/data';

import { walkFlowNodes, flowNodeLabel } from './flow-walk.js';
import {
  indexObjectGraph,
  indexServedObjectGraph,
  isUnjudgeable,
  objectsAsServed,
  recordsOf,
  resolveFieldPath,
  suggestName,
  type ObjectGraph,
} from './object-graph.js';
import { indexUnprovisionedAnchors, unprovisionedAnchorFix, unprovisionedAnchorVerdict } from './system-fields.js';
import { virtualFieldClause } from './validate-searchable-fields.js';
import type { UserTextParams } from './finding-user-text.js';

/** `error` where the sort cannot order the read; `warning` for the claim about a remote table this pass cannot see. */
export type FlowReadSortSeverity = 'error' | 'warning';

export interface FlowReadSortFinding {
  severity: FlowReadSortSeverity;
  rule: string;
  /** Human-readable location, e.g. `flow "print_quote" › node "Lines"`. */
  where: string;
  /** Config path, e.g. `flows[0].nodes[1].config.sort[0].field`. */
  path: string;
  message: string;
  hint: string;
  /**
   * The names this finding's user sentence interpolates, on the advisory push
   * site only (`validate-flow-read-sorts.user-text.ts`); see
   * `AuthoringFinding.userTextParams`.
   */
  userTextParams?: UserTextParams;
}

// Rule ids (registry entries).
/** The entry names no field of the object. */
export const FLOW_READ_SORT_FIELD_UNKNOWN = 'flow-read-sort-field-unknown';
/** The entry names a `formula` field, which has no stored column to order by. */
export const FLOW_READ_SORT_FIELD_UNSORTABLE = 'flow-read-sort-field-unsortable';
/**
 * The entry names a column the platform injects into an ADR-0015 `external`
 * object without storage behind it. A `warning`, as `sort-field-unprovisioned`
 * is: the remote table may carry a column of that name.
 */
export const FLOW_READ_SORT_FIELD_UNPROVISIONED = 'flow-read-sort-field-unprovisioned';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** The node type that reads rows, and the one that declares `sort`. */
const READ_NODE_TYPE = 'get_record';

/**
 * The name the USER sentence shows for a flow or an object: its stored `label`
 * when that is a non-blank string, else the API name. Only `userTextParams`
 * read it; `where`, `message` and `hint` keep the API names.
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = isRec(doc) ? doc.label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/** The spec's rule for a field name, which the config contract holds a sort entry's `field` to. */
const isFieldName = (name: string): boolean => FieldSchema.shape.name.unwrap().safeParse(name).success;

/** The three indexes one run of the rule reads, over the stack's objects. */
interface ReadSortIndexes {
  /** The objects as declared: `null` marks one that declares no field map. */
  declared: ObjectGraph;
  /** The objects as served, a field an `objectExtensions` entry adds included. */
  served: ObjectGraph;
  /** The served objects minus tied fields: what a definition may be judged on. */
  settled: ObjectGraph;
  /** object name → its injected columns with no storage. */
  anchors: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * Validate every `get_record` node's `sort` against the fields of the object it
 * reads. Pure `(stack) => Finding[]` (ADR-0019); safe on pre- or post-parse
 * stacks. An entry in another shape is the config contract's to refuse.
 */
export function validateFlowReadSorts(stack: AnyRec): FlowReadSortFinding[] {
  const findings: FlowReadSortFinding[] = [];
  if (!isRec(stack)) return findings;

  // Built lazily: a stack whose flows sort no read never pays them.
  let indexes: ReadSortIndexes | undefined;

  recordsOf(stack.flows).forEach((flow, flowIndex) => {
    const flowName = typeof flow.name === 'string' && flow.name ? flow.name : `#${flowIndex}`;
    // Every node, nested regions included (#4380).
    walkFlowNodes(flow, `flows[${flowIndex}]`).forEach(({ node, path: nodePath, regionTrail }, walkIndex) => {
      if (node.type !== READ_NODE_TYPE || !isRec(node.config)) return;
      const { objectName, sort } = node.config;
      if (!Array.isArray(sort) || typeof objectName !== 'string' || !objectName || objectName.includes('{')) return;

      indexes ??= {
        declared: indexObjectGraph(stack),
        served: indexServedObjectGraph(stack),
        settled: indexServedObjectGraph(stack, { tied: 'drop' }),
        anchors: indexUnprovisionedAnchors(stack),
      };
      // Not in this stack, or no field map to judge by. Asked of the DECLARED
      // object: an extension adding a field to an introspected schema does not
      // make the rest of that schema knowable.
      if (!indexes.declared.get(objectName)) return;

      const nodeName = flowNodeLabel(node, walkIndex);
      const where = `flow "${flowName}" › ${regionTrail ? `${regionTrail} › ` : ''}node "${nodeName}"`;

      sort.forEach((entry: unknown, index) => {
        if (!isRec(entry) || typeof entry.field !== 'string' || !isFieldName(entry.field)) return;
        const field = entry.field;
        const at = { where, path: `${nodePath}.config.sort[${index}].field` };

        const verdict = resolveFieldPath(indexes!.served, objectName, field);
        if (verdict?.kind === 'field-unknown') {
          findings.push({
            severity: 'error',
            rule: FLOW_READ_SORT_FIELD_UNKNOWN,
            ...at,
            message:
              `get_record sorts by '${field}', which is not a field of object '${objectName}', so the sort is dropped ` +
              `and the records come back in no particular order`,
            hint:
              `Fix the field name, or declare '${field}' on the object.` +
              suggestName(field, [...verdict.candidates, ...(indexes!.served.get(objectName)?.injected.keys() ?? [])]),
          });
          return;
        }
        if (isUnjudgeable(verdict) || verdict?.kind !== 'ok') return;

        // An author-DECLARED column of an anchor's name is one the author
        // vouches for, so only an injected one is asked about its storage.
        if (verdict.injected) {
          if (!indexes!.anchors.get(objectName)?.has(field)) return;
          findings.push({
            severity: 'warning',
            rule: FLOW_READ_SORT_FIELD_UNPROVISIONED,
            ...at,
            message:
              `get_record sort: ${unprovisionedAnchorVerdict(objectName, field)}, so the sort is dropped and the ` +
              `records come back in no particular order`,
            hint: unprovisionedAnchorFix(objectName, field),
            userTextParams: {
              flow: userTextName(flow, flowName),
              node: nodeName,
              field,
              object: userTextName(objectsAsServed(stack).objects.find((o) => o.name === objectName), objectName),
            },
          });
          return;
        }

        const type = indexes!.settled.get(objectName)?.fields.get(field)?.type;
        if (type !== undefined && isVirtualSearchField({ type })) {
          findings.push({
            severity: 'error',
            rule: FLOW_READ_SORT_FIELD_UNSORTABLE,
            ...at,
            message:
              `get_record sorts by '${field}' on object '${objectName}', ${virtualFieldClause(type)}, so the read is ` +
              `refused (INVALID_SORT) and the step fails the run`,
            hint: `Store the value in a field of '${objectName}' and sort by that field, or sort by another field`,
          });
        }
      });
    });
  });

  return findings;
}
