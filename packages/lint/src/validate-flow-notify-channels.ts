// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `notify` node naming a channel no plugin registers in the deployment.
 *
 * A channel is code a plugin registers with the messaging service, never data
 * an administrator adds later, so a name no plugin registers can only be a
 * typo or a missing plugin: at run time every delivery on it fails with
 * `channel 'NAME' not registered`, and the node records a warning, after the
 * flow was saved and armed with no word to its author (ruling 6810493176,
 * letter B).
 *
 * ## One judge for both flow write doors
 *
 * The `/automation` definition doors (`@objectstack/runtime`) refused this
 * first; the metadata door (`PUT /meta/flow/:name`) stored it and armed it
 * (#38174's premise measurement). One operation with two doors is judged by
 * one predicate, the governed one: {@link unregisteredNotifyChannels} is what
 * both doors ask, and this rule is how the metadata protocol's runtime publish
 * gate asks it.
 *
 * ## Judged against a SETTLED roster, never a registry still filling
 *
 * The channel registry fills during the boot (the messaging plugin registers
 * its `email`, `sms` and `push` providers from its own `kernel:ready`
 * handler), so an absence is a verdict only once nothing can still register
 * (AGENTS.md "Startup registry reads"). The rule judges only with the roster
 * its caller hands in, and a caller hands one in only once the boot has
 * settled. With no roster (every CLI command, whose stack does not say which
 * plugins the deployment loads) the rule judges nothing.
 *
 * The roster is the KNOWN channels: a lazy provider whose transport is not
 * installed yet (`email` with no email service) is known, so a node naming it
 * is never refused for it.
 *
 * Every node is judged, at any region depth (`collectFlowGraphs`).
 *
 * ## The two doors share the predicate, not the judging mode (intended)
 *
 * The `/automation` door refuses every write of a flow naming an unregistered
 * channel. The metadata door's runtime gate refuses only a finding the write
 * ADDS (the gate's differential against the stored item): an in-place save of
 * a flow already stored with the finding, from before this rule, still saves,
 * so an existing flow is never locked by a rule it predates, and the run-time
 * warning keeps naming the channel. A runtime package install meets the rule
 * as any other metadata-door write does: a packaged flow naming a channel of a
 * plugin the deployment lacks is refused there, which is the same failure the
 * flow would otherwise hit at its first run.
 */

import { collectFlowGraphs, type FlowNodeParsed } from '@objectstack/spec/automation';
import { recordsOf, nearestName } from './object-graph.js';

export const FLOW_NOTIFY_CHANNEL_UNREGISTERED = 'flow-notify-channel-unregistered';

/** One channel name a `notify` node's `channels` carries, and where. */
export interface NotifyChannelEntry {
  readonly channel: string;
  /** Its key path below the node's `config.channels`: `[]` for the string form, `[i]` for a list member. */
  readonly at: readonly number[];
}

/**
 * The channel names a `notify` node's `channels` value holds, read the way the
 * node's executor reads them at run time (`toStringList` in
 * `service-automation`'s `notify-node.ts`): a string or a list of strings,
 * read raw, each trimmed, blank entries dropped. An absent value names no
 * channel (the node then delivers to the inbox, the messaging default).
 */
export function notifyChannelEntries(value: unknown): NotifyChannelEntry[] {
  if (Array.isArray(value)) {
    const entries: NotifyChannelEntry[] = [];
    value.forEach((member, index) => {
      if (member == null) return;
      const channel = String(member).trim();
      if (channel) entries.push({ channel, at: [index] });
    });
    return entries;
  }
  if (typeof value === 'string' && value.trim()) return [{ channel: value.trim(), at: [] }];
  return [];
}

/** One `notify` node's channel that no plugin registers. */
export interface UnregisteredNotifyChannel {
  readonly nodeId: string;
  readonly channel: string;
  /** The key path from the flow root, dotted (`nodes.1.config.channels.0`). */
  readonly field: string;
  /** The region the node sits in, when it is not the top-level graph. */
  readonly scope?: string;
  /** The nearest known channel name, when one is close. */
  readonly near?: string;
  /** The sentence that names it. */
  readonly line: string;
}

/**
 * Every `notify` node channel in `flow` that `known` does not list, at any
 * region depth. The one predicate both flow write doors ask.
 */
export function unregisteredNotifyChannels(
  flow: unknown,
  known: readonly string[],
): UnregisteredNotifyChannel[] {
  if (!flow || typeof flow !== 'object') return [];
  const found: UnregisteredNotifyChannel[] = [];
  for (const graph of collectFlowGraphs(flow as { nodes?: readonly FlowNodeParsed[] })) {
    graph.nodes.forEach((node, index) => {
      if (node.type !== 'notify') return;
      const config = node.config as { channels?: unknown } | undefined;
      for (const { channel, at } of notifyChannelEntries(config?.channels)) {
        if (known.includes(channel)) continue;
        const field = [...graph.path, 'nodes', index, 'config', 'channels', ...at].join('.');
        const where = graph.scope ? ` (in ${graph.scope})` : '';
        const near = nearestName(channel, known);
        const line =
          `node '${node.id}' (\`notify\`)${where} names channel '${channel}' at ${field}, which no plugin ` +
          `registers in this deployment${near ? ` — did you mean '${near}'?` : ''}`;
        found.push({
          nodeId: String(node.id), channel, field, line,
          ...(graph.scope ? { scope: graph.scope } : {}),
          ...(near ? { near } : {}),
        });
      }
    });
  }
  return found;
}

export interface FlowNotifyChannelFinding {
  severity: 'error';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

/**
 * Flag every `notify` node channel outside `known`, the channels the
 * deployment's messaging service knows once its boot has settled. Returns
 * nothing when no roster is given.
 */
export function validateFlowNotifyChannels(
  stack: Record<string, unknown>,
  known: ReadonlySet<string> | undefined,
): FlowNotifyChannelFinding[] {
  const findings: FlowNotifyChannelFinding[] = [];
  if (!known || !stack || typeof stack !== 'object') return findings;
  const roster = [...known].sort();
  const flowList: readonly unknown[] = Array.isArray(stack.flows) ? stack.flows : [];
  for (const flow of recordsOf(stack.flows)) {
    const flowName = typeof flow.name === 'string' ? flow.name : '(unnamed flow)';
    const flowPath = `flows[${Math.max(flowList.indexOf(flow), 0)}]`;
    for (const hit of unregisteredNotifyChannels(flow, roster)) {
      findings.push({
        severity: 'error',
        rule: FLOW_NOTIFY_CHANNEL_UNREGISTERED,
        where: `flow '${flowName}' · node '${hit.nodeId}'`,
        path: `${flowPath}.${hit.field}`,
        message: `The ${hit.line}: the flow publishes, and every delivery on that channel fails at run time.`,
        hint: roster.length === 0
          ? 'This deployment registers no channel: install the plugin that provides one, or remove the channel.'
          : `Name a channel this deployment registers (${roster.join(', ')}), or install the plugin that provides '${hit.channel}'.`,
      });
    }
  }
  return findings;
}
