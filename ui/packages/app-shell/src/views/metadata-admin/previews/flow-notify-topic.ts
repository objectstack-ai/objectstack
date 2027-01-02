// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The topic a NEW `notify` step starts with.
 *
 * A notification template and a notification preference choose notifications by
 * topic, and every step without one sends under the same `notify`, so none of
 * those can be told apart there. A step the designer adds starts with a topic
 * the author sees in the step's panel and can change or clear; cleared, it
 * sends under `notify` as before. A step that exists is never given one.
 */

import { collectFlowGraphs } from '@objectstack/spec/automation';

/** `sys_notification.topic`'s length: an event with a longer topic cannot be stored. */
const TOPIC_MAX_LENGTH = 200;

/**
 * The flow's own name for its first step, then `NAME.2`, `NAME.3`, … for
 * another step of the same flow, so each message is chosen on its own. The dot
 * keeps the topic apart from every other flow's: a flow name holds none.
 * `undefined` while the flow has no name yet.
 */
export function newNotifyStepTopic(flowName: string | undefined, nodes?: readonly unknown[]): string | undefined {
  if (!flowName) return undefined;
  const used = new Set<unknown>();
  const graphs = collectFlowGraphs({ nodes: (nodes ?? []) as Parameters<typeof collectFlowGraphs>[0]['nodes'] });
  for (const node of graphs.flatMap((graph) => graph.nodes)) {
    if (node?.type === 'notify') used.add((node.config as { topic?: unknown } | undefined)?.topic);
  }
  let topic = flowName;
  for (let n = 2; used.has(topic); n++) topic = `${flowName}.${n}`;
  return topic.length <= TOPIC_MAX_LENGTH ? topic : undefined;
}
