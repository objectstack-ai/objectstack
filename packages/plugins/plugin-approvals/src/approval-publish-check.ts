// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 slice N45] The opening check's
 * conditions, reported where a flow or an object is published.
 *
 * The rule is the refusal at an approval's first request
 * (`approval-opening-check.ts`, slice B): the objects and the flows are
 * published apart, and only the first request has them all in hand. This
 * report is early notice, made wherever the parts are in view together. On the
 * seat's reading of 2026-11-29 05:24Z it is an error: the publish is refused
 * with the same sentences the first request would be refused with.
 *
 * What is judged, for a write that goes `active`:
 *
 *  - **A flow.** The written flow as an approval's root, and every flow the
 *    engine holds that calls it through a `subflow` or a `map`, to any depth,
 *    as a root too, each with the written body in place of the held one. The
 *    walk up the callers keeps a visited set, so a flow that calls itself and
 *    two flows that call each other end it, and it stops at
 *    {@link MAX_PUBLISH_ROOTS} roots: past that it judges the roots it holds,
 *    refuses nothing for the cap, and says so in {@link PublishJudgement.capped}.
 *  - **An object.** Every flow the engine holds that can start on a record of
 *    the object (its `start` node's `objectName`, or a start input that is a
 *    record of the object), or whose `map` names the object for its items, as
 *    a root, with the written object in place of the held one. Only gaps on
 *    the written object are reported: the publish of one object is not
 *    refused for another's.
 *  - **A package publish.** The batch's other `object` and `flow` drafts are
 *    read in place of the held items of their names, so a package that
 *    declares `closedStates` and repairs the flow it closes on in one publish
 *    is judged as it will be live, whichever draft is promoted first.
 *
 * What is not judged at publish, each a reading pinned by a test:
 *
 *  - **A draft.** Only a write that goes `active` is judged (ADR-0094 D1). A
 *    draft is judged when it is promoted.
 *  - **A part that cannot be read.** A callee the engine does not hold is not
 *    refused here (`unreadable_flow`). The first request refuses an approval
 *    it cannot read whole, and the publish gate of #35143 owns a call to a
 *    flow the deployment does not hold.
 *  - **The host.** A host with no `job` service is not refused at publish
 *    (`no_job_service`): it is a fact of the host, not of what is authored,
 *    and the first request refuses it.
 *  - **An application in which no object declares `closedStates`**, with the
 *    written object in place: nothing is read.
 */

import {
  allNodes,
  closedValuesOf,
  judgeApprovalOpening,
  type OpeningCheckSource,
  type OpeningFlow,
  type OpeningFlowBody,
  type OpeningGap,
} from './approval-opening-check.js';

/** How many flows a publish judges as an approval's root before it stops. */
export const MAX_PUBLISH_ROOTS = 64;
/** The gap kinds a publish does not report (see the module header). */
const NOT_AT_PUBLISH: ReadonlySet<OpeningGap['kind']> = new Set(['unreadable_flow', 'no_job_service']);

/** The write a publish gate judges. */
export interface PublishedItem {
  type: 'flow' | 'object';
  name: string;
  body: unknown;
  /**
   * A package publish's other `object` and `flow` drafts, which go `active`
   * with this write: each is read in place of the held item of its name, so a
   * batch is judged as it will be live, in any order.
   */
  pending?: { objects?: readonly unknown[]; flows?: readonly unknown[] };
}

/** The readers the publish check needs, as the engine holds things before the write. Every one answers, never throws. */
export interface PublishCheckSource {
  /** The object definition the engine holds under `name`, or `undefined`. */
  objectSchema(name: string): unknown;
  /** Every object definition the engine holds, or `undefined` where it cannot list them. */
  allObjects(): readonly unknown[] | undefined;
  /** Every flow name the engine holds, or `undefined` where it cannot list them. */
  flowNames(): Promise<readonly string[] | undefined>;
  /** The flow the engine holds under `name`; `null` when it cannot be read. */
  flow(name: string): Promise<OpeningFlow | null>;
  /** The flow a `subflow` or a `map` of the flow filed under `callerKey` names as `name`; `null` when it cannot be read. */
  calleeFlow(name: string, callerKey: string): Promise<OpeningFlow | null>;
  /** As {@link OpeningCheckSource.nodeDescriptor}. */
  nodeDescriptor: OpeningCheckSource['nodeDescriptor'];
}

/** What the publish check answers. */
export interface PublishJudgement {
  /** What the publish is refused for; empty when it goes ahead. */
  gaps: OpeningGap[];
  /** The walk stopped at {@link MAX_PUBLISH_ROOTS} roots: the roots past it were not judged. */
  capped: boolean;
}

/** Judge a write that goes `active`. */
export async function judgeApprovalPublish(item: PublishedItem, source: PublishCheckSource): Promise<PublishJudgement> {
  const none: PublishJudgement = { gaps: [], capped: false };
  const writtenFlow = item.type === 'flow' && isFlowBody(item.body) ? item.body : undefined;
  if (item.type === 'flow' && !writtenFlow) return none;

  // The engine as it will hold things once the write (and its batch) lands:
  // the written item, then the batch's other drafts, then what the engine holds.
  const batchObjects = new Map<string, unknown>();
  for (const o of item.pending?.objects ?? []) {
    const name = nameOf(o);
    if (name && !(item.type === 'object' && name === item.name)) batchObjects.set(name, o);
  }
  const batchFlows = new Map<string, OpeningFlowBody>();
  for (const f of item.pending?.flows ?? []) {
    const name = nameOf(f);
    if (name && isFlowBody(f) && !(item.type === 'flow' && name === item.name)) batchFlows.set(name, f);
  }
  const objectSchema = (name: string): unknown =>
    (item.type === 'object' && name === item.name ? item.body
      : batchObjects.has(name) ? batchObjects.get(name) : source.objectSchema(name));
  const overlay = (name: string): OpeningFlow | undefined =>
    (writtenFlow && name === item.name ? { key: item.name, body: writtenFlow }
      : batchFlows.has(name) ? { key: name, body: batchFlows.get(name)! } : undefined);
  const flow = async (name: string): Promise<OpeningFlow | null> => overlay(name) ?? source.flow(name);
  const calleeFlow = async (name: string, callerKey: string): Promise<OpeningFlow | null> =>
    overlay(name) ?? source.calleeFlow(name, callerKey);

  // Nothing is read in an application where no object declares the key.
  const heldObjects = source.allObjects();
  const listed = Array.isArray(heldObjects) || batchObjects.size > 0
    ? [...(heldObjects ?? []).filter((o) => !batchObjects.has(nameOf(o) ?? '')), ...batchObjects.values()]
    : undefined;
  const declares = (schema: unknown): boolean => closedValuesOf(schema) !== undefined;
  const appDeclares = item.type === 'object' && declares(item.body)
    ? true
    : Array.isArray(listed)
      ? listed.some((o) => !(item.type === 'object' && nameOf(o) === item.name) && declares(o))
      : false;
  if (!appDeclares) return none;

  const names = [...((await source.flowNames()) ?? []), ...batchFlows.keys()];
  const roots: string[] = [];
  let capped = false;
  if (item.type === 'flow') {
    // The written flow, then every flow that calls it, to any depth.
    const callers = new Map<string, Set<string>>();
    for (const name of new Set(names)) {
      if (name === item.name) continue;
      const held = await flow(name);
      if (!held) continue;
      for (const callee of calledNames(held.body)) {
        let set = callers.get(callee);
        if (!set) callers.set(callee, (set = new Set()));
        set.add(name);
      }
    }
    if (writtenFlow) {
      for (const callee of calledNames(writtenFlow)) {
        let set = callers.get(callee);
        if (!set) callers.set(callee, (set = new Set()));
        set.add(item.name);
      }
    }
    const seen = new Set<string>([item.name]);
    const queue = [item.name];
    while (queue.length > 0) {
      const name = queue.shift()!;
      if (roots.length >= MAX_PUBLISH_ROOTS) { capped = true; break; }
      roots.push(name);
      for (const caller of [...(callers.get(name) ?? [])].sort(cmp)) {
        if (seen.has(caller)) continue;
        seen.add(caller);
        queue.push(caller);
      }
    }
  } else {
    // Every flow that can start on a record of the object, or maps over its records.
    for (const name of [...new Set(names)].sort(cmp)) {
      const held = await flow(name);
      if (!held || !actsOnObject(held.body, item.name)) continue;
      if (roots.length >= MAX_PUBLISH_ROOTS) { capped = true; break; }
      roots.push(name);
    }
  }

  const checkSource: OpeningCheckSource = {
    objectSchema,
    calleeFlow,
    nodeDescriptor: source.nodeDescriptor,
    // A fact of the host, not of what is authored: the first request judges it.
    hostRunsReconciler: true,
  };
  const gaps: OpeningGap[] = [];
  const seenGaps = new Set<string>();
  for (const name of roots) {
    const root = await flow(name);
    if (!root) continue;
    const objects = rootObjectsOf(root.body);
    for (const rootObject of objects.length > 0 ? objects : [null]) {
      const judgement = await judgeApprovalOpening({ rootFlow: root, rootFlowName: name, rootObject }, checkSource);
      for (const gap of judgement.gaps) {
        if (NOT_AT_PUBLISH.has(gap.kind)) continue;
        if (item.type === 'object' && (gap as { object?: string }).object !== item.name) continue;
        const key = JSON.stringify(gap);
        if (seenGaps.has(key)) continue;
        seenGaps.add(key);
        gaps.push(gap);
      }
    }
  }
  return { gaps, capped };
}

/**
 * The objects a flow can start on a record of: its `start` node's
 * `objectName`, and the object of each start input that is a record
 * (`variables[].objectName` with `isInput`, #29425).
 */
export function rootObjectsOf(body: OpeningFlowBody): string[] {
  const out = new Set<string>();
  for (const node of body.nodes ?? []) {
    if (node.type !== 'start') continue;
    const object = node.config?.objectName;
    if (typeof object === 'string' && object) out.add(object);
  }
  const variables = (body as { variables?: unknown }).variables;
  if (Array.isArray(variables)) {
    for (const v of variables) {
      const object = (v as { objectName?: unknown; isInput?: unknown } | null)?.objectName;
      if ((v as { isInput?: unknown }).isInput === true && typeof object === 'string' && object) out.add(object);
    }
  }
  return [...out].sort(cmp);
}

/** Whether a flow can start on a record of `object`, or one of its `map` nodes names `object` for its items. */
function actsOnObject(body: OpeningFlowBody, object: string): boolean {
  if (rootObjectsOf(body).includes(object)) return true;
  return allNodes(body).some((n) => n.type === 'map' && n.config?.itemObject === object);
}

/** The flow names the `subflow` and `map` nodes of a flow call, at any region depth. */
function calledNames(body: OpeningFlowBody): string[] {
  const out = new Set<string>();
  for (const node of allNodes(body)) {
    if (node.type !== 'subflow' && node.type !== 'map') continue;
    const name = node.config?.flowName;
    if (typeof name === 'string' && name) out.add(name);
  }
  return [...out];
}

function isFlowBody(value: unknown): value is OpeningFlowBody {
  return value !== null && typeof value === 'object' && Array.isArray((value as { nodes?: unknown }).nodes);
}

function nameOf(schema: unknown): string | undefined {
  const name = (schema as { name?: unknown } | null)?.name;
  return typeof name === 'string' ? name : undefined;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
