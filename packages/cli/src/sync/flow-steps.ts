// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D2] The `script` steps of a flow: the ones that carry code. */

import { FLOW_REGION_SLOTS_BY_TYPE } from '@objectstack/spec/automation';

type Value = Record<string, unknown>;
type Path = Array<string | number>;

export interface ScriptStep {
  /** Every step of a flow has an id of its own, those inside another step included. */
  id: string;
  /** Where the step is in the flow. */
  path: Path;
  config: Value;
}

const isRecord = (v: unknown): v is Value => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The `script` steps of a flow, those inside a loop or another step that holds steps included. */
export function scriptSteps(flow: Value): ScriptStep[] {
  const inGraph = (graph: unknown, path: Path): ScriptStep[] => {
    if (!isRecord(graph) || !Array.isArray(graph.nodes)) return [];
    return graph.nodes.flatMap((node, i): ScriptStep[] => {
      if (!isRecord(node)) return [];
      const at = [...path, 'nodes', i];
      const config = isRecord(node.config) ? node.config : {};
      if (node.type === 'script') return [{ id: String(node.id), path: at, config }];
      return (FLOW_REGION_SLOTS_BY_TYPE.get(String(node.type)) ?? []).flatMap(({ key }) => {
        const held = config[key];
        return Array.isArray(held) ? held.flatMap((inner, n) => inGraph(inner, [...at, 'config', key, n])) : inGraph(held, [...at, 'config', key]);
      });
    });
  };
  return inGraph(flow, []);
}
