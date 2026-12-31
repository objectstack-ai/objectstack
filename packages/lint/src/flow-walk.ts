// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared flow-node traversal for the rules that inspect `FlowNode.config`
 * (issue #4380) — the flow-side counterpart of `page-walk.ts`, and here for the
 * same reason: every rule had hand-written the same one-liner,
 *
 * ```ts
 * const nodes = Array.isArray(flow.nodes) ? (flow.nodes as AnyRec[]) : [];
 * ```
 *
 * …and every one of them was therefore blind to the same thing.
 *
 * ## What the one-liner misses
 *
 * `FlowRegionSchema` (`@objectstack/spec/automation`) holds a FULL
 * `nodes: z.array(FlowNodeSchema)`, and four config slots carry one:
 *
 * | node type   | slot(s)                          |
 * |-------------|----------------------------------|
 * | `try_catch` | `config.try`, `config.catch`     |
 * | `loop`      | `config.body`                    |
 * | `parallel`  | `config.branches[].nodes`        |
 *
 * Regions nest arbitrarily (a region node may itself be a `try_catch`). Before
 * this walk, a node moved into any of them left the checking behind:
 * `flow-node-write-unknown-field` and `flow-update-readonly-field` — both
 * GATING errors — reported nothing, and `approval-approver-*` went quiet too.
 *
 * `validate-flow-template-paths` failed a third way, worth naming because it is
 * the one a reader would not predict: it scans a node's whole `config` for
 * string leaves, so it still SAW tokens inside a region — but its `filter`
 * position split only looks at the top level of the node it was handed, so a
 * nested filter token lost its position and the #3810 finding silently
 * downgraded from `error` to `warning`, reported against the wrapping
 * `try_catch` instead of the `get_record` that cannot run. Being visible is not
 * the same as being judged correctly, which is why {@link WalkedFlowNode}
 * carries a real per-node `path` rather than only the node object.
 *
 * ## The double-count trap
 *
 * A container node is yielded too — it has its own config worth checking (a
 * `loop`'s `collection`, a `try_catch`'s `retry`). But its `config` physically
 * CONTAINS every descendant, so any rule that walks config recursively would
 * report each nested finding twice: once at the inner node, once at the
 * container. {@link WalkedFlowNode.localConfig} is the container's config with
 * the region slots removed — the view a recursive scan must use. Rules that
 * read named keys (`config.fields`, `config.objectName`) can use either.
 */

import { FLOW_REGION_SLOTS_BY_TYPE, FLOW_REGION_CONFIG_KEYS } from '@objectstack/spec/automation';

export type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Config keys that hold a nested region, by owning node type.
 *
 * Projected from `@objectstack/spec/automation` rather than declared here
 * (#4401). This used to be a local copy with its own reconciliation test — as
 * did the ADR-0087 conversion walk's copy and the spec-side control-flow walk's.
 * Three tables, three tests each pinning its own copy, and nothing that would
 * fail if they drifted from ONE ANOTHER: every copy was individually protected
 * and the set was not. A fourth construct is now a single entry in
 * `spec/src/automation/region-slots.ts`.
 *
 * The **walk** below stays here. It takes raw authored records (not
 * `FlowNodeParsed`), and it yields per-node diagnostic paths and label trails —
 * formatting that is lint's business, not the protocol's (Prime Directive #2).
 * Only the table is shared; the three traversals stay separate because they walk
 * different units for different consumers.
 */
export const REGION_SLOTS: ReadonlyMap<string, readonly string[]> = new Map(
  [...FLOW_REGION_SLOTS_BY_TYPE].map(([type, slots]) => [type, slots.map(s => s.key)]),
);

/** Every config key that may hold region nodes, across all node types. */
export const REGION_CONFIG_KEYS: ReadonlySet<string> = FLOW_REGION_CONFIG_KEYS;

/**
 * Depth cap. Regions are a tree in parsed metadata, so this is not a cycle
 * guard — it is a cheap promise that a hand-authored (pre-parse) stack cannot
 * make a lint hang. Well past anything reviewable: five levels of nested
 * try/loop/parallel is already an unreadable flow.
 */
export const MAX_REGION_DEPTH = 16;

/** A visited flow node plus everything needed to locate and describe it. */
export interface WalkedFlowNode {
  /** The node record itself. */
  node: AnyRec;
  /** Config path, e.g. `flows[0].nodes[1].config.catch.nodes[0]`. */
  path: string;
  /**
   * The node's config with the region slots THIS node type declares stripped —
   * what a rule that scans config RECURSIVELY must read, or it reports every
   * descendant's finding a second time against this node. `undefined` when the
   * node has no config.
   *
   * "This node type declares" is the load-bearing half, and it is exactly the
   * set the walk below descends into: remove fewer and a nested finding is
   * reported twice, remove more and a key that was never a region is deleted
   * from the view unread. That second failure is not hypothetical — `body` is a
   * region slot on `loop` AND the canonical request-payload key on an `http`
   * node, so stripping the flat union blinded every recursive scan to the whole
   * of `http.config.body`: a `{record.<field>}` token there interpolated at run
   * time (the 17.x executor interpolated the raw config wholesale) and rendered
   * a silent empty value into an outbound request with nothing to see it.
   * (Since #19939 the body is a value slot and such a token is refused by its
   * judge; the scans still read it for the wrong-syntax hints.)
   */
  localConfig?: AnyRec;
  /**
   * Region breadcrumb from the flow root, e.g. `try_catch "Guard" › catch`.
   * Empty string for a top-level node, so a caller can append it unconditionally.
   */
  regionTrail: string;
  /** 0 for a top-level node; 1 inside one region; and so on. */
  depth: number;
}

/** A node's label for diagnostics: `label` → `id` → `#index`. */
export function flowNodeLabel(node: AnyRec, index: number): string {
  return strName(node.label) ?? strName(node.id) ?? `#${index}`;
}

/**
 * A flow's name for a USER sentence (`userTextParams`): its `label`, then its
 * machine `name`, then `(flow N)`. A builder reads a flow by the label Studio
 * shows them; the machine name is the fallback for a flow that declares none,
 * the way {@link flowNodeLabel} falls back to a node's `id`.
 */
export function flowDisplayLabel(flow: AnyRec, index: number): string {
  return strName(flow.label) ?? strName(flow.name) ?? `(flow ${index})`;
}

const EMPTY_SLOTS: readonly string[] = [];

/** The region slots a node type owns — empty for every non-container type. */
export function ownRegionKeys(nodeType: unknown): readonly string[] {
  const type = strName(nodeType);
  return (type ? REGION_SLOTS.get(type) : undefined) ?? EMPTY_SLOTS;
}

/**
 * `config` minus `regionKeys`, or `undefined` when there is no config.
 *
 * Copy-on-write: a config carrying none of those keys comes back by reference.
 *
 * **Pass the OWNING node's slots** ({@link ownRegionKeys}), not the flat union.
 * The union is a different question — "every key that holds a region on SOME
 * node type" — and answering it here deletes keys that are ordinary config on
 * the node in hand: `body` is `loop`'s region slot and `http`'s request payload,
 * `branches` and `try` are as available to any other node type. A recursive scan
 * reading the union view therefore cannot see those keys at all, silently, which
 * is the reverse of the double-count this view exists to prevent and strictly
 * worse: a double-count is visible in the output.
 *
 * `regionKeys` is REQUIRED — there is deliberately no default (#16405). The
 * union was the default until #16111's remaining caller was fixed, to bound
 * that change to the two rules it named, and the cost of leaving it was exactly
 * what this parameter documents: `lint-flow-patterns.ts` inherited the trap by
 * writing the shorter call and was blind to an `http` node's `body` for the
 * reason above, silently, for as long as the default existed. With the
 * parameter required, the next caller that has not decided which question it is
 * asking does not compile instead of quietly asking the wrong one.
 *
 * `regionKeys: []` is a real answer (strip nothing) and is distinct from
 * {@link ownRegionKeys}' answer for a non-container type, which happens to be
 * the same empty list arrived at by asking.
 *
 * Exported since #5383 because {@link WalkedFlowNode.localConfig} is not the only
 * consumer that needs this view. `lint-flow-patterns.ts` walks graphs rather than
 * nodes (it needs each region's `edges` too, which this walk does not carry), but
 * its recursive config scans hit the identical double-count trap described above —
 * so it reads the same region-stripped view, from this one definition.
 */
export function stripRegions(
  config: unknown,
  regionKeys: Iterable<string>,
): AnyRec | undefined {
  if (!isRec(config)) return undefined;
  const strip = regionKeys instanceof Set ? regionKeys : new Set(regionKeys);
  if (strip.size === 0) return config;
  let out: AnyRec | undefined;
  for (const key of Object.keys(config)) {
    if (!strip.has(key)) continue;
    out ??= { ...config };
    delete out[key];
  }
  return out ?? config;
}

/**
 * Walk every node of a flow, depth-first, including those nested in
 * `try_catch` / `loop` / `parallel` regions. Yields each with its own config
 * path, so a finding lands on the node that is actually wrong.
 *
 * `flowPath` is the caller's path prefix for the flow (e.g. `flows[3]`).
 * `maxDepth` is for a rule that may not leave a nested node out in silence.
 */
export function walkFlowNodes(flow: AnyRec, flowPath: string, maxDepth: number = MAX_REGION_DEPTH): WalkedFlowNode[] {
  const out: WalkedFlowNode[] = [];
  if (!isRec(flow)) return out;

  // The lists still open, the innermost last: a flow may nest deeper than calls may.
  const open: Array<{ nodes: unknown[]; basePath: string; trail: string; depth: number; next: number }> = [];
  const enter = (nodes: unknown, basePath: string, trail: string, depth: number): void => {
    if (Array.isArray(nodes) && depth <= maxDepth) open.push({ nodes, basePath, trail, depth, next: 0 });
  };
  enter(flow.nodes, `${flowPath}.nodes`, '', 0);
  for (let list = open[open.length - 1]; list; list = open[open.length - 1]) {
    const { nodes, basePath, trail, depth } = list;
    const index = list.next;
    list.next += 1;
    if (index >= nodes.length) {
      open.pop();
      continue;
    }
    const raw = nodes[index];
    if (!isRec(raw)) continue;
    const path = `${basePath}[${index}]`;
    // The slots this node OWNS — the same lookup that decides where the walk
    // descends below, so `localConfig` removes exactly what was walked
    // separately and nothing else.
    const ownSlots = ownRegionKeys(raw.type);
    out.push({
      node: raw,
      path,
      localConfig: stripRegions(raw.config, ownSlots),
      regionTrail: trail,
      depth,
    });
    if (ownSlots.length === 0 || !isRec(raw.config)) continue;
    const config = raw.config;
    const here = `${strName(raw.type)} "${flowNodeLabel(raw, index)}"`;

    // Entered last to first, so that the first is walked first.
    for (const slot of [...ownSlots].reverse()) {
      const value = config[slot];
      if (slot === 'branches') {
        // parallel: an array of regions, each with its own nodes.
        if (!Array.isArray(value)) continue;
        for (let b = value.length - 1; b >= 0; b -= 1) {
          const branch: unknown = value[b];
          if (!isRec(branch)) continue;
          const branchName = strName(branch.name) ?? `#${b}`;
          enter(branch.nodes, `${path}.config.branches[${b}].nodes`, joinTrail(trail, `${here} › branch ${branchName}`), depth + 1);
        }
        continue;
      }
      if (!isRec(value)) continue;
      enter(value.nodes, `${path}.config.${slot}.nodes`, joinTrail(trail, `${here} › ${slot}`), depth + 1);
    }
  }

  return out;
}

function joinTrail(trail: string, segment: string): string {
  return trail ? `${trail} › ${segment}` : segment;
}
