// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify — the local flow run (`os verify --flow`).
//
// A flow is the item most often saved clean and dead at run time, and the one
// a static rule sees least of: a node type no executor runs, a trigger that
// never binds, a write the data layer refuses. This family runs ONE flow once
// against the booted ephemeral stack and reports what the engine did: each
// node's status, the first failure with its code and the node named, and what
// the run wrote.
//
// ## How the run starts: the way production starts it
//
//  - A record-change flow is started by its own trigger: the run writes the
//    triggering record through the engine's write door as the signed-in dev
//    admin (`hooks.run`), so the record-change trigger the boot bound fires the
//    flow exactly as a save does. A create or write leg inserts the record; an
//    update leg seeds it first (the seed door fires no trigger) and then saves
//    it unchanged, so a condition comparing old and new values sees no change;
//    a delete leg seeds it and deletes it.
//  - A flow its own trigger starts with no caller is started with no caller,
//    through the `automation` service's own `execute`, with the context that
//    trigger builds:
//     - an API trigger hands the request body in as both `record` and
//       `params`, with `event: 'api'` (`trigger-api/src/api-trigger.ts`, the
//       queue consumer in `arm`). The body is `--flow-input`.
//     - a time-relative sweep hands each swept row in as `record` and as
//       `params`, with the watched `object` and `event: 'time_relative'`
//       (`trigger-schedule/src/time-relative-trigger.ts`, the per-row context
//       in the sweep). The row is `--flow-record`, seeded first (the seed door
//       fires no trigger), so the run gets a row that is in the table, as a
//       swept one is.
//     - a schedule, or any other flow declared `runAs: 'system'`, gets
//       `--flow-input` as its `params` and no caller-supplied keys
//       (`flows.run(…, { system: true })`). A real tick seeds its own
//       `jobId` / `flowName` / `schedule` params instead, and an acting
//       organization a binding declares; neither is reproduced here.
//  - Every other flow is started by a person: through the runtime's trigger
//    route as the dev admin (`flows.run(…, { as })`).
//
// A trigger the deployment's scheduled-work switch keeps unarmed
// (`unboundCause: 'deployment_policy'`, which the spec's
// `FLOW_UNBOUND_CAUSES` calls an operator setting and not a defect) is
// reported as not armed, with the engine's sentence, and the flow still runs
// through the no-caller start above: the graph is what is under test. Every
// other unbound cause is a defect, and the flow is not run.
//
// Nothing here re-derives an engine decision. Whether the trigger is bound,
// and why not, is the engine's own runtime state (`getFlowRuntimeStates`, the
// sentence `/automation/_status` serves); which node types no executor runs is
// the engine's own audit (`getUnknownNodeTypeAudit`); the node trace is the
// run's own log (`listRuns`); what the run wrote is the engine's middleware
// chain (`observeWrites`). All of them are read-only seams the engine already
// exposes.
//
// ## Confinement: the run writes to the ephemeral stack only
//
// `bootStack` boots the app on an in-memory database, but an app that declares
// datasources gets them connected too (a federated object writes through its
// own driver). Before the run starts, this family registers one middleware on
// the engine's chain that refuses every write (insert, update, delete, purge,
// restore) whose object resolves to any driver other than the stack's own
// default one, the in-memory database the boot created. The refusal happens
// before the driver is called, so the other datasource is never touched; the
// node that wrote fails with the refusal, and the report names the object and
// its datasource. `flow-run.test.ts` pins it against a recording driver.
//
// ## Outbound nodes are not executed
//
// Four node types call out of the process: `http`, `connector_action` (and
// every connector a plugin contributes, which runs behind it), `notify` and
// `script`. Run for real they would reach real systems with the project's own
// credentials. Before the run starts, this family replaces each of those four
// executors the boot registered, on this stack's engine only, with a stand-in
// that executes nothing and fails the node with a guard-class result: a guard
// result never follows a `fault` edge. A plugin's own node type that calls out
// under another name is not stood in, and runs for real.
//
// How a stop is reported:
//  - Each step is classified. A stop is the stopped node's own step, or a
//    step whose failure carries the stand-in's sentence: a container around
//    it, or a `subflow` / `map` node whose child run was stopped (the child's
//    error text reaches the parent's step, but not its guard class, so a
//    `fault` edge on the calling node is still followed).
//  - The first failure is the first failing step that is not a stop. Only
//    when no other step failed and the run failed is the stop why it ended:
//    then the verdict is `stopped` and the first failure is `outbound_not_run`
//    naming the outbound node (the child's node, for a child flow).
//  - A stop the run went on past (a `try_catch` region's catch, or a fault
//    edge on a calling node) is a note: what came after reads a call that
//    never happened.
//  - Every stood-in node the run reached is listed in `outboundStops`.
// The run log stays the engine's own. Running outbound nodes locally is not
// offered.

import { isServiceNotRegisteredError } from '@objectstack/core';
import { collectFlowGraphs } from '@objectstack/spec/automation';
import type { ObjectQL, OperationContext } from '@objectstack/objectql';
import type { AutomationEngine } from '@objectstack/service-automation';
import type { VerifyStack } from './harness.js';
import type { EngineRow, FlowRun, ObservedWrite } from './handle.js';

/** What the caller asks to run. */
export interface FlowRunRequest {
  /** The flow's machine name. */
  flow: string;
  /**
   * For a record-change flow: the field values of the record whose write
   * starts it. Ignored (and said so) for any other flow.
   */
  record?: EngineRow;
  /** For a flow started directly: its input, handed as the start's `params`. */
  input?: EngineRow;
}

/** What the run came to. */
export type FlowRunVerdict = 'completed' | 'failed' | 'paused' | 'refused' | 'skipped' | 'stopped' | 'not_run';

/** How the run was started (see the file header). */
export type FlowRunStart = 'record_write' | 'trigger_route' | 'system' | 'none';

/** One node the run executed, as the run's own log records it. */
export interface FlowRunStep {
  nodeId: string;
  nodeType: string;
  label?: string;
  status: 'success' | 'failure' | 'skipped';
  /** The container the step ran in (a loop body, a parallel branch, a try or catch region). */
  region?: string;
  error?: { code: string; message: string };
}

/** One write the engine received while the run was open. */
export interface FlowRunWrite {
  object: string;
  operation: ObservedWrite['operation'];
  /** The ids written, as the engine answered them (an insert) or as the write addressed them. */
  ids: string[];
  outcome: 'written' | 'refused';
  /** The refusal's own code, when the engine refused it and the error carries one. */
  code?: string;
  /** The datasource the object routes to: the stack's own default driver's name, or the bound datasource. */
  datasource: string;
  /** `true` when this family's confinement refused it: the object routes outside the ephemeral stack. */
  confined?: boolean;
}

/** Why the run did not prove the flow. */
export type FlowRunFailureKind =
  /** The app's composition holds no automation service. */
  | 'no_automation'
  /** No flow of that name is registered. */
  | 'flow_not_registered'
  /** The flow is switched off. */
  | 'flow_disabled'
  /** The flow's trigger never binds, or binds to an object nobody can write. */
  | 'trigger_unbound'
  /** A node type no executor runs. */
  | 'no_executor'
  /** A record-change flow was asked to run with no record to write. */
  | 'record_required'
  /** The start itself was refused before any node ran. */
  | 'start_refused'
  /** The triggering write landed and no run of the flow followed it. */
  | 'not_started'
  /** A node failed. */
  | 'node_failed'
  /** The run failed with no failing step in its log. */
  | 'run_failed'
  /** A write outside the ephemeral stack was refused. */
  | 'confined_write'
  /** The run reached an outbound node, which this run does not execute: it stopped there. Not a defect. */
  | 'outbound_not_run'
  /** The ephemeral driver could not be identified, so the run was not started. */
  | 'confinement_unavailable';

export interface FlowRunFailure {
  kind: FlowRunFailureKind;
  message: string;
  /** The engine's own code, when it gave one. */
  code?: string;
  nodeId?: string;
  nodeType?: string;
  /** The trigger, named: its type and the object it watches. */
  trigger?: string;
}

/** The flow's trigger, as the engine's runtime state reports it. */
export interface FlowRunTrigger {
  type: string;
  object?: string;
  /** The start node's `triggerType` token (`record-after-create`, …), when it declares one. */
  event?: string;
  bound: boolean;
  reason?: string;
  cause?: string;
}

export interface FlowRunReport {
  app: string;
  flow: string;
  verdict: FlowRunVerdict;
  start: FlowRunStart;
  trigger?: FlowRunTrigger;
  /** The triggering record a record-change run wrote. */
  record?: { object: string; operation: 'insert' | 'update' | 'delete'; id?: string };
  runId?: string;
  /** Every node the run executed, in the order the log records them. */
  steps: FlowRunStep[];
  /** Every node whose type no executor runs, reached or not. */
  missingExecutors: Array<{ nodeId: string; nodeType: string; region?: string }>;
  /** Every outbound node the run reached and did not execute, in a child flow too, in the order reached. */
  outboundStops: Array<{ nodeId: string; nodeType: string }>;
  firstFailure?: FlowRunFailure;
  /** What the run wrote: every write the engine received while it was open, the triggering write excluded. */
  writes: FlowRunWrite[];
  /**
   * The confinement: the one datasource the run may write, how many writes it
   * refused, and the outbound node types this run does not execute.
   * `datasource` is empty when the report ends before the confinement is set
   * (nothing was started, so nothing could write).
   */
  confinement: { datasource: string; refused: number; outbound: string[] };
  /** Notes the reader needs (a skipped start, an ignored record, a paused node). */
  notes: string[];
  summary: { steps: number; failedSteps: number; writes: number; hardFailures: number };
}

/** The writes the confinement judges: every verb that changes a row. */
const CONFINED_OPERATIONS: ReadonlySet<OperationContext['operation']> = new Set([
  'insert',
  'update',
  'delete',
  'purge',
  'restore',
]);

/**
 * The run history the engine keeps for itself. Its rows are the engine's
 * bookkeeping of the run, not something the flow wrote.
 */
const RUN_HISTORY_OBJECTS: ReadonlySet<string> = new Set(['sys_automation_run']);

/** The automation members this family reads, each typed as the engine's own member. */
type FlowRunAutomation = Pick<
  AutomationEngine,
  | 'getFlow'
  | 'listRuns'
  | 'getFlowRuntimeStates'
  | 'getUnknownNodeTypeAudit'
  | 'execute'
  | 'getRegisteredNodeTypes'
  | 'getActionDescriptor'
  | 'registerNodeExecutor'
>;
type RunLogEntry = Awaited<ReturnType<AutomationEngine['listRuns']>>[number];
type RuntimeState = ReturnType<AutomationEngine['getFlowRuntimeStates']>[number];

/**
 * The engines whose chain already carries the confinement middleware, each
 * with the list the current run's refusals go to (the engine has no way to
 * take a middleware back, so a second run on the same stack swaps the list).
 */
const confinedEngines = new WeakMap<object, { refused: ConfinedRefusal[] }>();

/** One write the confinement refused. */
export interface ConfinedRefusal {
  object: string;
  datasource: string;
  operation: ObservedWrite['operation'];
}

/**
 * How a failing step's message is recognised as the outbound stand-in's stop:
 * the node's own step, a container's, or a `subflow` / `map` node's, whose
 * error text carries the child's. Captures the stopped node's id and type.
 */
const OUTBOUND_SENTENCE = /does not execute outbound nodes: '([^']+)' \(([^)]+)\)/;

/** How a failing step's message is recognised as the confinement's refusal (the engine wraps the node's code). */
const CONFINEMENT_SENTENCE = /run writes to the ephemeral stack only/;

/** The command these refusals name, unless the caller is another one (`./item-run.ts`). */
const FLOW_COMMAND = 'verify --flow';

/** The refusal the confinement throws: the ADR-0112 pair, and the object and datasource named. */
function confinementRefusal(command: string, object: string, datasource: string, operation: string): Error {
  const error = new Error(
    `${command}: ${command === FLOW_COMMAND ? 'a flow run' : 'a run'} writes to the ephemeral stack only, and '${object}' routes to datasource ` +
      `'${datasource}', which is not the in-memory database this run booted — the ${operation} was refused before ` +
      'that datasource was called.',
  ) as Error & { code: string; status: number; statusCode: number; confinedObject: string };
  error.code = 'PERMISSION_DENIED';
  error.status = 403;
  error.statusCode = 403;
  error.confinedObject = object;
  return error;
}

/** The name of the datasource `object` routes to, as the engine resolves it. */
function datasourceOf(ql: ObjectQL, object: string): string {
  return ql.resolveEffectiveDatasource(object) ?? ql.getDefaultDriverName() ?? 'default';
}

/**
 * Register the confinement middleware on the stack's engine, once. Answers the
 * ephemeral datasource's name, or `undefined` when the engine names no default
 * driver (then nothing can be judged, and the run is not started).
 */
export function confineToEphemeral(ql: ObjectQL, refused: ConfinedRefusal[], command = FLOW_COMMAND): string | undefined {
  const defaultName = ql.getDefaultDriverName();
  const ephemeral = defaultName ? ql.getDriverByName(defaultName) : undefined;
  if (!defaultName || !ephemeral) return undefined;
  const held = confinedEngines.get(ql);
  if (held) {
    held.refused = refused;
    return defaultName;
  }
  const sink = { refused };
  confinedEngines.set(ql, sink);
  ql.registerMiddleware(async (op: OperationContext, next: () => Promise<void>) => {
    if (!CONFINED_OPERATIONS.has(op.operation)) return next();
    if (ql.getDriverForObject(op.object) === ephemeral) return next();
    const datasource = datasourceOf(ql, op.object);
    sink.refused.push({ object: op.object, datasource, operation: op.operation as ConfinedRefusal['operation'] });
    throw confinementRefusal(command, op.object, datasource, op.operation);
  });
  return defaultName;
}

/** The node types that call out of the process: this run does not execute them. */
const OUTBOUND_NODE_TYPES: readonly string[] = ['http', 'connector_action', 'notify', 'script'];

/** One outbound node the run reached, and that the stand-in did not execute. */
export interface OutboundStop {
  nodeId: string;
  nodeType: string;
}

/**
 * The engines whose outbound executors are already stood in, each with the
 * list the current run's stops go to (the same swap as the confinement).
 */
const standInEngines = new WeakMap<object, { types: string[]; stopped: OutboundStop[] }>();

/**
 * Replace each outbound executor the engine registered with a stand-in that
 * executes nothing. Once per engine; answers the types it stands in for.
 */
export function standInOutbound(
  automation: Pick<AutomationEngine, 'getRegisteredNodeTypes' | 'getActionDescriptor' | 'registerNodeExecutor'>,
  stopped: OutboundStop[],
  command = FLOW_COMMAND,
): string[] {
  const held = standInEngines.get(automation);
  if (held) {
    held.stopped = stopped;
    return held.types;
  }
  const registered = new Set(automation.getRegisteredNodeTypes());
  const types = OUTBOUND_NODE_TYPES.filter((type) => registered.has(type));
  const sink = { types, stopped };
  standInEngines.set(automation, sink);
  for (const type of types) {
    const descriptor = automation.getActionDescriptor(type);
    automation.registerNodeExecutor({
      type,
      ...(descriptor ? { descriptor } : {}),
      async execute(node) {
        sink.stopped.push({ nodeId: node.id, nodeType: type });
        return {
          success: false,
          // Guard class: the stop must not follow a `fault` edge into the
          // author's handler for a call that was never made.
          errorClass: 'guard',
          error:
            `${command} does not execute outbound nodes: '${node.id}' (${type}) would call out of the process, ` +
            'so it was not run, and nothing that depends on it is proven',
        };
      },
    });
  }
  return types;
}

function strings(values: unknown[]): string[] {
  return values.filter((v) => typeof v === 'string' || typeof v === 'number').map(String);
}

/** The ids one observed write wrote or addressed. */
function idsOf(write: ObservedWrite): string[] {
  if (write.outcome.status === 'resolved' && write.operation === 'insert') {
    const result = write.outcome.result as unknown;
    const rows = Array.isArray(result) ? result : [result];
    return strings(rows.map((r) => (r as EngineRow | null)?.id));
  }
  const id = write.where?.id ?? (Array.isArray(write.data) ? undefined : write.data?.id);
  return id === undefined ? [] : strings([id]);
}

/** The start node's `triggerType` token, when it declares a single one. */
function startEventOf(definition: { nodes?: unknown } | null): string | undefined {
  const nodes = Array.isArray(definition?.nodes) ? (definition!.nodes as Array<{ type?: unknown; config?: unknown }>) : [];
  const start = nodes.find((n) => n?.type === 'start');
  const token = (start?.config as { triggerType?: unknown } | undefined)?.triggerType;
  return typeof token === 'string' ? token : undefined;
}

/** Whether the start node declares a start condition. */
function hasStartCondition(definition: { nodes?: unknown } | null): boolean {
  const nodes = Array.isArray(definition?.nodes) ? (definition!.nodes as Array<{ type?: unknown; config?: unknown }>) : [];
  const start = nodes.find((n) => n?.type === 'start');
  return (start?.config as { condition?: unknown } | undefined)?.condition != null;
}

/** The write a record-change leg makes: create and write legs insert, the others act on a seeded row. */
function legOperation(event: string | undefined): 'insert' | 'update' | 'delete' {
  if (event && /-update$/.test(event)) return 'update';
  if (event && /-delete$/.test(event)) return 'delete';
  return 'insert';
}

/** Every node whose type the engine's audit names as having no executor, with where it sits. */
function missingExecutorNodes(
  definition: { nodes?: unknown; edges?: unknown } | null,
  unknownTypes: readonly string[],
): FlowRunReport['missingExecutors'] {
  if (!definition || unknownTypes.length === 0 || !Array.isArray(definition.nodes)) return [];
  const unknown = new Set(unknownTypes);
  const found: FlowRunReport['missingExecutors'] = [];
  const graphs = collectFlowGraphs({
    nodes: definition.nodes as never,
    edges: (Array.isArray(definition.edges) ? definition.edges : []) as never,
  });
  for (const graph of graphs) {
    for (const node of graph.nodes as ReadonlyArray<{ id?: unknown; type?: unknown }>) {
      if (typeof node.type !== 'string' || !unknown.has(node.type)) continue;
      found.push({
        nodeId: typeof node.id === 'string' ? node.id : node.type,
        nodeType: node.type,
        ...(graph.scope ? { region: graph.scope } : {}),
      });
    }
  }
  return found;
}

function stepOf(entry: RunLogEntry['steps'][number]): FlowRunStep {
  return {
    nodeId: entry.nodeId,
    nodeType: entry.nodeType,
    ...(entry.nodeLabel ? { label: entry.nodeLabel } : {}),
    status: entry.status,
    ...(entry.regionKind && entry.parentNodeId ? { region: `${entry.regionKind} of '${entry.parentNodeId}'` } : {}),
    ...(entry.error ? { error: { code: entry.error.code, message: entry.error.message } } : {}),
  };
}

const VERDICT_OF_STATUS: Readonly<Record<string, FlowRunVerdict>> = {
  completed: 'completed',
  failed: 'failed',
  paused: 'paused',
  refused: 'refused',
  cancelled: 'failed',
  timed_out: 'failed',
};

/**
 * Run one flow once against the booted stack and report what the engine did.
 * Never throws for anything the flow does: every failure is on the report.
 * The stack should be one booted for this run alone: the confinement
 * middleware stays on its engine for the stack's life.
 */
export async function runFlowProof(stack: VerifyStack, config: any, request: FlowRunRequest): Promise<FlowRunReport> {
  const flow = request.flow;
  const report: FlowRunReport = {
    app: config?.manifest?.id ?? config?.manifest?.namespace ?? 'app',
    flow,
    verdict: 'not_run',
    start: 'none',
    steps: [],
    missingExecutors: [],
    outboundStops: [],
    writes: [],
    confinement: { datasource: '', refused: 0, outbound: [] },
    notes: [],
    summary: { steps: 0, failedSteps: 0, writes: 0, hardFailures: 0 },
  };
  const finish = (): FlowRunReport => summarize(report);

  // 1. The automation service the app's composition holds.
  let automation: FlowRunAutomation;
  try {
    automation = await stack.kernel.getServiceAsync<FlowRunAutomation>('automation');
  } catch (e) {
    if (!isServiceNotRegisteredError(e)) throw e;
    report.firstFailure = {
      kind: 'no_automation',
      message:
        "this app's composition holds no automation service, so no flow runs here or under `os serve` — declare " +
        "requires: ['automation'] (and 'triggers' for a flow its own trigger starts)",
    };
    return finish();
  }

  // 2. The flow as the engine registered it: what a run executes.
  const definition = (await automation.getFlow(flow)) as ({ nodes?: unknown; edges?: unknown; runAs?: unknown } & EngineRow) | null;
  if (!definition) {
    report.firstFailure = {
      kind: 'flow_not_registered',
      message: `no flow named '${flow}' is registered on the booted stack`,
    };
    return finish();
  }

  // 3. The node types no executor runs: the engine's own audit, read after the
  //    boot sealed the vocabulary, mapped onto the nodes that carry them.
  const audit = automation.getUnknownNodeTypeAudit().find((entry) => entry.flowName === flow);
  report.missingExecutors = missingExecutorNodes(definition, audit?.unknownTypes ?? []);

  // 4. The trigger, as the engine's runtime state reports it.
  const state: RuntimeState | undefined = automation.getFlowRuntimeStates().find((row) => row.name === flow);
  const event = startEventOf(definition);
  if (state?.triggerType) {
    report.trigger = {
      type: state.triggerType,
      ...(state.object ? { object: state.object } : {}),
      ...(event ? { event } : {}),
      bound: state.bound,
      ...(state.reason ? { reason: state.reason } : {}),
      ...(state.unboundCause ? { cause: state.unboundCause } : {}),
    };
  }
  if (state && !state.enabled) {
    report.firstFailure = { kind: 'flow_disabled', message: `flow '${flow}' is switched off, so nothing starts it` };
    return finish();
  }
  const triggerName = report.trigger
    ? `'${report.trigger.type}'${report.trigger.object ? ` on '${report.trigger.object}'` : ''}`
    : undefined;
  const policyUnarmed = report.trigger?.bound === false && report.trigger.cause === 'deployment_policy';
  if (policyUnarmed) {
    report.notes.push(
      `the trigger ${triggerName} is not armed on this deployment: ${report.trigger!.reason ?? 'its scheduled-work switch is off'}. ` +
        'That is an operator setting, not a defect; the flow was run anyway with no caller, as the trigger would start it',
    );
  } else if (report.trigger && !report.trigger.bound) {
    report.firstFailure = {
      kind: 'trigger_unbound',
      trigger: triggerName,
      message:
        `the flow's trigger ${triggerName} never binds, so nothing ever starts it: ` +
        (report.trigger.reason ?? 'the engine reports it unbound'),
    };
    return finish();
  }
  const recordChange = report.trigger?.type === 'record_change';
  if (recordChange && report.trigger?.object && !stack.metadata.object(report.trigger.object)) {
    report.firstFailure = {
      kind: 'trigger_unbound',
      trigger: triggerName,
      message: `the flow's trigger ${triggerName} watches an object this stack does not register, so no write ever fires it`,
    };
    return finish();
  }

  // 5. The confinement, before anything writes.
  const ql = stack.kernel.getService<ObjectQL>('objectql');
  const refused: ConfinedRefusal[] = [];
  const ephemeral = confineToEphemeral(ql, refused);
  if (!ephemeral) {
    report.firstFailure = {
      kind: 'confinement_unavailable',
      message: 'the booted engine names no default driver, so the run cannot be confined to the ephemeral stack and was not started',
    };
    return finish();
  }
  report.confinement.datasource = ephemeral;
  const stopped: OutboundStop[] = [];
  report.confinement.outbound = [...standInOutbound(automation, stopped)];

  // 6. Start it, the way production starts it, observing every write.
  const runsBefore = new Set((await automation.listRuns(flow, { limit: 100 })).map((r) => r.id));
  let result: FlowRun | undefined;
  let startRefusal: { code?: string; message: string } | undefined;
  let triggerWrite: ObservedWrite | undefined;
  let observed: ObservedWrite[] = [];

  if (recordChange) {
    const object = report.trigger!.object!;
    if (!request.record) {
      report.firstFailure = {
        kind: 'record_required',
        trigger: triggerName,
        message:
          `a record-change flow starts from a write of a '${object}' record; name the record's fields ` +
          `(--flow-record '{"field":"value"}') and the run writes it to fire the trigger`,
      };
      return finish();
    }
    if (request.input) report.notes.push('the input was ignored: a record-change flow starts from the record it is handed');
    const operation = legOperation(event);
    report.start = 'record_write';
    report.record = { object, operation };
    if (operation !== 'insert') {
      report.notes.push(
        operation === 'update'
          ? 'the record was seeded and then saved unchanged: a condition comparing old and new values sees no change'
          : 'the record was seeded and then deleted',
      );
    }
    const admin = await stack.signIn();
    try {
      let id: string | undefined;
      if (operation !== 'insert') {
        const [seeded] = await stack.seed(object, [{ ...request.record }]);
        id = seeded?.id === undefined ? undefined : String(seeded.id);
      }
      observed = await stack.observeWrites(async () => {
        if (operation === 'insert') {
          const row = await stack.hooks.run(object, 'insert', { ...request.record }, { as: admin });
          id = row?.id === undefined ? undefined : String(row.id);
        } else if (operation === 'update') {
          await stack.hooks.run(object, 'update', { ...request.record, id }, { as: admin });
        } else {
          await stack.hooks.run(object, 'delete', { id }, { as: admin });
        }
      });
      if (id !== undefined) report.record.id = id;
    } catch (e) {
      startRefusal = { code: (e as { code?: string })?.code, message: (e as Error)?.message ?? String(e) };
    }
    triggerWrite = observed.find((w) => w.object === object && w.operation === operation);
  } else if (report.trigger?.type === 'api' || report.trigger?.type === 'time_relative') {
    // The context the trigger itself builds (file header): the API trigger's
    // queue consumer, or the time-relative sweep's per-row context.
    const api = report.trigger.type === 'api';
    report.start = 'system';
    let context: Record<string, unknown> | undefined;
    if (api) {
      if (request.record) report.notes.push("the record was ignored: an API-triggered flow's record is the request body, given as --flow-input");
      const body = { ...(request.input ?? {}) };
      context = { record: body, params: { ...body }, event: 'api' };
    } else {
      const object = report.trigger.object;
      if (!request.record) {
        report.firstFailure = {
          kind: 'record_required',
          trigger: triggerName,
          message:
            `a time-relative flow runs once per swept '${object ?? 'record'}' row; name the row's fields ` +
            `(--flow-record '{"field":"value"}') and the run seeds it and hands it in as the sweep does`,
        };
        return finish();
      }
      if (request.input) report.notes.push("the input was ignored: a time-relative sweep's params are the swept row");
      try {
        let row: EngineRow = { ...request.record };
        if (object && stack.metadata.object(object)) {
          const [seeded] = await stack.seed(object, [{ ...request.record }]);
          if (seeded) row = seeded;
          report.record = { object, operation: 'insert', ...(row.id !== undefined ? { id: String(row.id) } : {}) };
          report.notes.push('the record was seeded first, so the run is handed a row that is in the table, as a swept row is');
        }
        // The sweep's own context, its system-start mark included.
        context = { record: row, ...(object ? { object } : {}), event: 'time_relative', startedBySystem: true, params: row };
      } catch (e) {
        startRefusal = { code: (e as { code?: string })?.code, message: (e as Error)?.message ?? String(e) };
      }
    }
    if (context) {
      try {
        observed = await stack.observeWrites(async () => {
          result = { ...(await automation.execute(flow, context as never)), flowName: flow };
        });
      } catch (e) {
        startRefusal = { code: (e as { code?: string })?.code, message: (e as Error)?.message ?? String(e) };
      }
    }
  } else {
    if (request.record) report.notes.push('the record was ignored: only a record-change or time-relative flow starts from a record');
    const selfStarted = report.trigger !== undefined || definition.runAs === 'system';
    report.start = selfStarted ? 'system' : 'trigger_route';
    const opts = selfStarted ? ({ system: true } as const) : { as: await stack.signIn() };
    try {
      observed = await stack.observeWrites(async () => {
        result = await stack.flows.run(flow, request.input, opts as never);
      });
    } catch (e) {
      startRefusal = { code: (e as { code?: string })?.code, message: (e as Error)?.message ?? String(e) };
    }
  }

  // 7. The run the start caused: the run log's entries that were not there before.
  const fresh = (await automation.listRuns(flow, { limit: 100 })).filter((r) => !runsBefore.has(r.id));
  fresh.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const run = fresh[0];
  if (fresh.length > 1) report.notes.push(`${fresh.length} runs of the flow started; the first is reported`);

  // The engine's observer sits on the same chain; a write the confinement
  // refused never reaches the driver, and is reported from the confinement's
  // own record of it, after the writes the observer saw.
  report.writes = [
    ...observed
      .filter((w) => w !== triggerWrite && !RUN_HISTORY_OBJECTS.has(w.object))
      .map((w): FlowRunWrite => ({
        object: w.object,
        operation: w.operation,
        ids: idsOf(w),
        outcome: w.outcome.status === 'refused' ? 'refused' : 'written',
        ...(w.outcome.status === 'refused' && w.outcome.code ? { code: w.outcome.code } : {}),
        datasource: datasourceOf(ql, w.object),
      })),
    ...refused.map((r): FlowRunWrite => ({
      object: r.object,
      operation: r.operation,
      ids: [],
      outcome: 'refused',
      code: 'PERMISSION_DENIED',
      datasource: r.datasource,
      confined: true,
    })),
  ];
  report.confinement.refused = refused.length;

  report.outboundStops = stopped.map((o) => ({ ...o }));

  if (run) {
    report.runId = run.id;
    report.steps = (run.steps ?? []).map(stepOf);
    report.verdict = VERDICT_OF_STATUS[run.status] ?? 'failed';
    // A stand-in stop is classified per step: the stopped node's own step, or a
    // step whose failure carries the stand-in's sentence (a container, or a
    // `subflow` / `map` node whose child run was stopped). The first failure is
    // the first failing step that is NOT a stop; a stop is why the run ended
    // only when no other step failed.
    const isStop = (step: FlowRunStep): boolean =>
      stopped.some((o) => o.nodeId === step.nodeId && o.nodeType === step.nodeType) ||
      OUTBOUND_SENTENCE.test(step.error?.message ?? '');
    const failingSteps = report.steps.filter((s) => s.status === 'failure');
    const failing = failingSteps.find((s) => !isStop(s));
    const stopStep = failingSteps.find(isStop);
    if (failing) {
      const confinedWrite = refused.length > 0 && CONFINEMENT_SENTENCE.test(failing.error?.message ?? '');
      const missing = report.missingExecutors.some((m) => m.nodeId === failing.nodeId);
      report.firstFailure = {
        kind: confinedWrite ? 'confined_write' : missing ? 'no_executor' : 'node_failed',
        nodeId: failing.nodeId,
        nodeType: failing.nodeType,
        ...(failing.error?.code ? { code: failing.error.code } : {}),
        message: failing.error?.message ?? `node '${failing.nodeId}' failed`,
      };
    } else if (stopStep && report.verdict === 'failed') {
      // The stop itself ended the run: name the outbound node, which for a
      // child flow's node is the one its sentence names, not the calling node.
      const named = OUTBOUND_SENTENCE.exec(stopStep.error?.message ?? '');
      const nodeId = named?.[1] ?? stopStep.nodeId;
      const nodeType = named?.[2] ?? stopStep.nodeType;
      report.verdict = 'stopped';
      report.firstFailure = {
        kind: 'outbound_not_run',
        nodeId,
        nodeType,
        ...(stopStep.error?.code ? { code: stopStep.error.code } : {}),
        message: stopStep.error?.message ?? `outbound node '${nodeId}' was not executed`,
      };
      report.notes.push(
        `the run ended at outbound node '${nodeId}' (${nodeType}), which verify --flow does not execute` +
          (nodeId !== stopStep.nodeId ? `, reached through '${stopStep.nodeId}' (${stopStep.nodeType})` : '') +
          ': no node after it is proven',
      );
    } else if (report.verdict === 'failed') {
      report.firstFailure = { kind: 'run_failed', message: run.error ?? `run ${run.id} failed with no failing step in its log` };
    }
    if (report.outboundStops.length > 0 && report.verdict !== 'stopped') {
      const names = report.outboundStops.map((o) => `'${o.nodeId}' (${o.nodeType})`).join(', ');
      report.notes.push(
        `outbound node(s) ${names} were not executed; the run went on past the stop (a try region's catch, or a fault edge on a calling subflow or map node, handled it as a failed call), so what came after reads a call that never happened`,
      );
    }
    if (report.verdict === 'paused') {
      const last = report.steps[report.steps.length - 1];
      report.notes.push(`the run paused${last ? ` after node '${last.nodeId}' (${last.nodeType})` : ''}; that is normal for a screen, wait or approval`);
    }
  } else if (startRefusal) {
    report.firstFailure = {
      kind: refused.length > 0 ? 'confined_write' : 'start_refused',
      ...(startRefusal.code ? { code: startRefusal.code } : {}),
      message: startRefusal.message,
    };
  } else if (result && result.success === false) {
    report.verdict = 'failed';
    report.firstFailure = {
      kind: 'start_refused',
      ...(result.code ? { code: result.code } : {}),
      message: result.error ?? 'the engine refused to start the flow',
    };
  } else if (result && (result.output as { skipped?: unknown } | undefined)?.skipped === true) {
    report.verdict = 'skipped';
    const reason = (result.output as { reason?: unknown }).reason;
    report.notes.push(`the engine skipped the run (${typeof reason === 'string' ? reason : 'no reason given'}), so no node ran: this is not a proof that the flow works`);
  } else if (recordChange && hasStartCondition(definition)) {
    report.verdict = 'skipped';
    report.notes.push("the write started no run: the start node's condition decides whether it runs, and no run means it did not hold for this record — not a proof that the flow works");
  } else {
    report.firstFailure = {
      kind: 'not_started',
      ...(triggerName ? { trigger: triggerName } : {}),
      message: recordChange
        ? `the ${report.record?.operation ?? 'write'} of the '${report.trigger?.object}' record landed and no run of the flow followed it: its trigger ${triggerName} did not fire`
        : 'the start returned and no run of the flow is in its log',
    };
  }
  return finish();
}

/** Count what the report proves and what it failed. */
function summarize(report: FlowRunReport): FlowRunReport {
  const failedSteps = report.steps.filter((s) => s.status === 'failure').length;
  // An outbound node this run did not execute is not a defect of the flow.
  let hardFailures = report.firstFailure && report.firstFailure.kind !== 'outbound_not_run' ? 1 : 0;
  // A node with no executor the run did not reach is still a node that cannot run.
  hardFailures += report.missingExecutors.filter((m) => m.nodeId !== report.firstFailure?.nodeId).length;
  // A confined write the flow swallowed (a fault edge, a try region) left the run green and the write unlanded.
  if (report.firstFailure?.kind !== 'confined_write') hardFailures += report.confinement.refused > 0 ? 1 : 0;
  report.summary = { steps: report.steps.length, failedSteps, writes: report.writes.length, hardFailures };
  return report;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The text face of a {@link FlowRunReport}, in the shape of the other families' reports. */
export function formatFlowRunReport(report: FlowRunReport): string {
  const lines: string[] = [`\n=== objectstack verify — flow run — ${report.app} ===`];
  const t = report.trigger;
  lines.push(
    `  flow: ${report.flow}; started by ${report.start === 'record_write' ? 'a record write' : report.start === 'system' ? 'its own trigger (no caller)' : report.start === 'trigger_route' ? 'the trigger route, as the dev admin' : 'nothing'}` +
      (t
        ? `; trigger ${t.type}${t.object ? ` on ${t.object}` : ''}${t.event ? ` (${t.event})` : ''} ` +
          (t.bound ? 'bound' : t.cause === 'deployment_policy' ? 'not armed on this deployment (scheduled work is switched off)' : 'NOT BOUND')
        : ''),
  );
  if (report.record) {
    lines.push(`  record: ${report.record.operation} ${report.record.object}${report.record.id ? ` ${report.record.id}` : ''}`);
  }
  if (report.confinement.datasource) {
    lines.push(`  confined to datasource '${report.confinement.datasource}' (the in-memory database this run booted)`);
  }
  if (report.confinement.outbound.length > 0) {
    lines.push(`  not executed: outbound node types ${report.confinement.outbound.join(', ')} (the run stops at the first one it reaches)`);
  }
  for (const s of report.steps) {
    const mark = s.status === 'success' ? '✓' : s.status === 'failure' ? '✗' : '–';
    const where = s.region ? ` [${s.region}]` : '';
    const label = s.label && s.label !== s.nodeId ? ` "${s.label}"` : '';
    lines.push(
      `  ${mark} ${s.nodeId} <${s.nodeType}>${label}${where}  ${s.status}` +
        (s.error ? ` — ${s.error.code}: ${clip(s.error.message, 200)}` : ''),
    );
  }
  // A node the run reached is already on its step line above; one it did not reach is named here.
  for (const m of report.missingExecutors.filter((x) => !report.steps.some((s) => s.nodeId === x.nodeId))) {
    lines.push(`  ✗ ${m.nodeId} <${m.nodeType}>${m.region ? ` [${m.region}]` : ''}  NO EXECUTOR: not reached by this run, and no installed plugin runs this node type`);
  }
  for (const w of report.writes) {
    lines.push(
      `  ${w.outcome === 'written' ? '+' : '✗'} wrote ${w.operation} ${w.object}${w.ids.length ? ` ${w.ids.join(', ')}` : ''}` +
        ` (datasource ${w.datasource})` +
        (w.outcome === 'refused' ? ` REFUSED${w.code ? ` ${w.code}` : ''}${w.confined ? ': outside the ephemeral stack' : ''}` : ''),
    );
  }
  const f = report.firstFailure;
  if (f) {
    const where = f.nodeId ? ` at node '${f.nodeId}'${f.nodeType ? ` <${f.nodeType}>` : ''}` : f.trigger ? ` at trigger ${f.trigger}` : '';
    lines.push(`  first failure${where}: ${f.kind}${f.code ? ` ${f.code}` : ''} — ${clip(f.message, 300)}`);
  }
  for (const note of report.notes) lines.push(`  note: ${note}`);
  const s = report.summary;
  lines.push(
    `  ── run ${report.verdict.toUpperCase()}${report.runId ? ` (${report.runId})` : ''}: ${s.steps} step(s), ${s.failedSteps} failed, ` +
      `${s.writes} write(s), ${report.confinement.refused} refused outside the ephemeral stack; ${s.hardFailures} hard failure(s)`,
  );
  return lines.join('\n');
}
