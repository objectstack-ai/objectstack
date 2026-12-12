// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R6 ▲7, #40399] What the flow lint says about an approval
 * node's `restorePriorValues`: two findings, both warnings, neither refusing
 * anything (`os validate` / `os build` / `os lint` and the publish gate print
 * them and go on).
 *
 *  - {@link FLOW_APPROVAL_RESTORE_CANNOT_ACT}: an approval node that WRITES
 *    `restorePriorValues: true` in a flow whose own start is not a record
 *    update. A request opened from that start holds no prior values (R3), so
 *    the restore puts nothing back; the finding names the start. A node that
 *    leaves the key out is NOT reported: the key is on wherever it is not
 *    written, and every create-started approval would otherwise carry a
 *    finding its author can do nothing about.
 *  - {@link FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES}: an approval node whose
 *    restore is on (written `true`, or left out) and whose `reject` edge
 *    reaches an approval node, itself included, in a flow a record update
 *    starts. The next request would be asked to approve the values the reject
 *    has just put back. The finding names the two ways out: send the record
 *    back through the `revise` edge (ADR-0044), or switch the restore off on
 *    that node. `restorePriorValues: false` is not reported. A flow whose start
 *    is not a record update is not judged here: its requests hold no prior
 *    values from that start, and a written `true` there is the first finding.
 *
 * The node config is read as authored: a stack's parse judges an approval's
 * config against `ApprovalNodeConfigSchema` without writing its defaults back,
 * so a key left out stays out here.
 *
 * Called by `lintFlowPatterns` (`lint-flow-patterns.ts`) for every graph of a
 * flow, its own and each nested region's, with that graph's own edges.
 */

import { APPROVAL_NODE_TYPE, recordChangeTriggerFiresOnUpdate, resolveFlowTriggerKind } from '@objectstack/spec/automation';

type AnyRec = Record<string, unknown>;

/** The finding shape `lintFlowPatterns` returns (`FlowLintFinding`), as far as these rules fill it. */
export interface ApprovalRestoreFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
  severity: 'warning';
  path?: string;
}

/** An approval node writes `restorePriorValues: true` where the flow's start holds no prior values. */
export const FLOW_APPROVAL_RESTORE_CANNOT_ACT = 'flow-approval-restore-cannot-act';
/** An approval node restores on a reject whose edge leads on to an approval node. */
export const FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES = 'flow-approval-restore-reject-reapproves';

const isRecord = (v: unknown): v is AnyRec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The flow's start node's `config` (`{}` without one). */
function startConfigOf(flow: AnyRec): AnyRec {
  const nodes = Array.isArray(flow.nodes) ? flow.nodes : [];
  const start = nodes.find((n): n is AnyRec => isRecord(n) && n.type === 'start');
  return isRecord(start?.config) ? start.config : {};
}

/** Whether the flow's own start is a record update: a record-change trigger that binds `beforeUpdate` or `afterUpdate`. */
export function flowStartsOnRecordUpdate(flow: AnyRec): boolean {
  const triggerType = startConfigOf(flow).triggerType;
  return typeof triggerType === 'string' && recordChangeTriggerFiresOnUpdate(triggerType);
}

/** The flow's start, as a finding names it (only asked of a flow {@link flowStartsOnRecordUpdate} says is not one). */
export function flowStartPhrase(flow: AnyRec): string {
  const cfg = startConfigOf(flow);
  const triggerType = cfg.triggerType;
  if (typeof triggerType === 'string' && triggerType.trim().startsWith('record-')) {
    const op = /^record-(?:before|after)-(create|insert|delete)$/.exec(triggerType.trim())?.[1];
    const what = op === 'delete' ? 'a record delete' : op ? 'a record create' : 'a record trigger';
    return `${what} (\`triggerType: '${triggerType.trim()}'\`)`;
  }
  if (Array.isArray(triggerType)) return `a list of record events (\`triggerType: [${triggerType.map((t) => `'${String(t)}'`).join(', ')}]\`)`;
  switch (resolveFlowTriggerKind(flow)) {
    case 'time_relative': return 'a time-relative sweep (`config.timeRelative`)';
    case 'schedule': return 'a schedule';
    case 'api': return 'an API call';
    default: break;
  }
  if (flow.type === 'screen') return 'a screen (`type: \'screen\'`)';
  return 'a manual start (no trigger)';
}

/** The approval node ids reached from `targets` (themselves included) over `edges`, in breadth-first order. */
function approvalsReachedFrom(
  targets: readonly string[],
  edges: readonly AnyRec[],
  typeById: ReadonlyMap<string, string>,
): string[] {
  const seen = new Set<string>();
  const queue = [...targets];
  const reached: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    if (seen.has(cur) || !typeById.has(cur)) continue;
    seen.add(cur);
    if (typeById.get(cur) === APPROVAL_NODE_TYPE) reached.push(cur);
    for (const e of edges) {
      if (e.source === cur && typeof e.target === 'string') queue.push(e.target);
    }
  }
  return reached;
}

const edgeLabelOf = (e: AnyRec): string => (typeof e.label === 'string' ? e.label.trim().toLowerCase() : '');

/**
 * Scan one graph of `flow` (its `nodes` and `edges`; `at` names it in a
 * finding's `where`) for the two findings in the header. `pathOf` places a
 * node's finding on its document path where the caller knows it.
 */
export function scanApprovalRestore(
  flow: AnyRec,
  flowName: string,
  at: string,
  nodes: readonly AnyRec[],
  edges: readonly AnyRec[],
  findings: { push(finding: ApprovalRestoreFinding): unknown },
  pathOf?: (node: AnyRec) => string | undefined,
): void {
  const approvals = nodes.filter((n) => n.type === APPROVAL_NODE_TYPE && typeof n.id === 'string' && n.id);
  if (approvals.length === 0) return;
  const onUpdate = flowStartsOnRecordUpdate(flow);
  const typeById = new Map<string, string>(
    nodes.filter((n) => typeof n.id === 'string').map((n) => [n.id as string, typeof n.type === 'string' ? n.type : '']),
  );
  for (const node of approvals) {
    const id = node.id as string;
    const cfg = isRecord(node.config) ? node.config : {};
    const written = Object.prototype.hasOwnProperty.call(cfg, 'restorePriorValues');
    const path = pathOf?.(node);
    const placed = path ? { path: `${path}.config` } : {};
    if (!onUpdate) {
      if (cfg.restorePriorValues !== true) continue;
      findings.push({
        severity: 'warning',
        where: `${at} · approval '${id}'`,
        ...placed,
        message:
          `approval '${id}' writes \`restorePriorValues: true\`, but flow '${flowName}' starts on ` +
          `${flowStartPhrase(flow)}, not on an update of a record: a request opened from that start holds no ` +
          'values from before a save, so the restore puts nothing back.',
        hint:
          `Remove \`restorePriorValues\` from node '${id}' (it is on by default and acts only where a record ` +
          "update started the approval), or start the flow on a record update (`triggerType: 'record-after-update'`).",
        rule: FLOW_APPROVAL_RESTORE_CANNOT_ACT,
      });
      continue;
    }
    if (cfg.restorePriorValues === false) continue;
    const rejectTargets = edges
      .filter((e) => e.source === id && edgeLabelOf(e) === 'reject' && typeof e.target === 'string')
      .map((e) => e.target as string);
    if (rejectTargets.length === 0) continue;
    const reached = approvalsReachedFrom(rejectTargets, edges, typeById);
    if (reached.length === 0) continue;
    const next = reached.includes(id) ? id : reached[0];
    findings.push({
      severity: 'warning',
      where: `${at} · approval '${id}'`,
      ...placed,
      message:
        `approval '${id}' puts the record back to its values before submission on a reject ` +
        `(\`restorePriorValues\` ${written ? 'is `true`' : 'is on by default'}), and its 'reject' edge leads to ` +
        `approval '${next}'${next === id ? ' (itself)' : ''}: the next request would be asked to approve the values ` +
        'the reject has just put back.',
      hint:
        `Send the record back for revision through a 'revise' edge into an 'approval_revise' node instead ` +
        `(ADR-0044), or set \`restorePriorValues: false\` on node '${id}'.`,
      rule: FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES,
    });
  }
}
