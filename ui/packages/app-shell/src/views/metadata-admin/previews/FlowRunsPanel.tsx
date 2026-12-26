// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowRunsPanel — run history for a flow, fetched from the automation engine
 * (`GET /api/v1/automation/{namespace}/{name}/runs`, or `/{name}/runs` for a flow
 * whose package is not known; the observability surface next to
 * resume/screen). Renders each run's status / start time / duration with an
 * expandable step log (the `ExecutionLog.steps` ADR-0019 / objectstack-ai/objectstack#1479 shape). Body
 * steps that ran inside a structured control-flow region — a `loop` iteration,
 * a `parallel` branch, or a `try`/`catch` handler — are nested under their
 * container node and grouped by iteration / branch (objectstack-ai/objectstack#1505), so authors can see
 * where a run paused or failed *and which iteration did it*, without leaving the
 * Studio. A step may also carry advisory `warnings` (objectstack-ai/objectstack#3407) — e.g. a write to a
 * `readonly` field the data layer legally stripped — rendered amber beneath the
 * step without demoting its `success` status.
 *
 * Degrades like the palette fetch: offline / plugin-absent / older backend →
 * a quiet "history unavailable" note, never an error state that blocks the
 * designer. A server that answers with a refusal is not one of those: its
 * sentence is shown as sent ({@link FlowRunsRefusal}).
 */

import * as React from 'react';
import { useDisplayLocale } from '@object-ui/i18n';
import { actionErrorDetail, formatDateTimeStamp } from '@object-ui/core';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Clock, Loader2, PauseCircle, RefreshCw, SkipForward } from 'lucide-react';
import { EmptyDescription, cn } from '@object-ui/components';
import { collectFlowGraphs, type ExecutionStatus, type ExecutionStepLog } from '@objectstack/spec/automation';
import { recordChangeTriggerHookEvents } from '@objectstack/spec/browser-safe';
import { apiBase, useFlowNodePalette } from './useFlowNodePalette.js';
import { t as tr, tFormat, translateFlowMeta, translateNodeLabel } from '../i18n.js';
import { fieldsForNodeType, localizeFlowFields } from '../inspectors/flow-node-config.js';
import { NODE_PALETTE, defaultNodeLabel, flowNodeDisplayName, type PaletteItem } from './flow-canvas-parts.js';
import { consoleApiFetch } from '../metadataClientFactory.js';
import { flowDoorPath } from '../../studio-design/packages-io.js';

/** The console's one authenticated fetch: a read waits there while the system starts, a write is sent once (objectstack#44574). */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

/** An error on a run/step. The engine sends the run-level `error` as a plain
 *  string (`ExecutionLog.error`) while a step-level error is a `{code,message}`
 *  object — the panel accepts either shape. */
type RunError = string | { code?: string; message?: string };

/** Step entry of a run log (spec `ExecutionStepLogSchema`, fields we render). */
interface RunStep {
  nodeId: string;
  nodeType?: string;
  status: 'success' | 'failure' | 'skipped' | string;
  durationMs?: number;
  error?: RunError;
  // objectstack-ai/objectstack#1505: structured-region grouping. A step that ran inside a `loop` /
  // `parallel` / `try_catch` body region is tagged by the engine with its
  // immediate container so the panel can nest it, instead of showing the
  // container as one opaque step. Absent on top-level (main-graph) steps.
  parentNodeId?: string;
  /** Zero-based iteration of the enclosing `loop`, carried through any nesting. */
  iteration?: number;
  /** Zero-based index of the enclosing `parallel` branch (objectstack#14414). */
  branch?: number;
  /** Region kind the step ran in: `loop-body` | `parallel-branch` | `try` | `catch`. */
  regionKind?: string;
  // objectstack-ai/objectstack#3407: advisory warnings the engine attaches to an otherwise-successful step
  // — e.g. an `update_record` whose write to a `readonly` / `readonlyWhen` field
  // was legally stripped by the data layer. The step still `success`es (the strip
  // is legitimate semantics); the warning is the only signal the intended write
  // didn't land, which the server-side WARN log never surfaced in the run trace.
  warnings?: string[];
}

/** A step plus the region body steps that ran under it — the execution tree the
 *  panel renders. Reconstructed from the engine's flat, pre-order step log by
 *  {@link buildStepTree}. */
export interface StepTreeNode {
  step: RunStep;
  children: StepTreeNode[];
}

/** Run log entry (spec `ExecutionLogSchema`, fields we render). */
export interface FlowRun {
  id: string;
  status: 'completed' | 'failed' | 'paused' | 'running' | 'cancelled' | string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  trigger?: { type?: string; userId?: string; object?: string };
  steps?: RunStep[];
  error?: RunError;
  /** `failed`: how many of its steps failed. A completed run may have some; absent on a run nobody counted. */
  summary?: { failed?: number };
}

/**
 * Normalize a run/step error to its human-readable message. The engine emits a
 * run-level `error` as a plain string but a step-level error as `{code,message}`
 * — reading `.message` off the string case silently dropped the run failure
 * reason (the whole point of the Runs panel for a failed run), so accept both.
 */
export function errorText(e: RunError | undefined | null): string | undefined {
  if (!e) return undefined;
  if (typeof e === 'string') return e || undefined;
  const m = e.message;
  return typeof m === 'string' && m ? m : undefined;
}

/**
 * Reconstruct the execution tree from the engine's flat, pre-order step log
 * (objectstack-ai/objectstack#1505). Each step carries its **immediate** structured-region container in
 * `parentNodeId`; the container's own step always precedes its body steps in the
 * array, and a whole region's steps are contiguous (the engine appends
 * `NodeExecutionResult.childSteps` in one shot). A stack walk therefore rebuilds
 * the nesting exactly, and it is robust to the two things that break naive
 * grouping: repeated `nodeId`s (a loop body node runs once per iteration) and
 * regions nested inside regions.
 *
 * Degrades safely: a step whose `parentNodeId` has no open ancestor — e.g. a
 * container step was dropped by durable-history truncation — is surfaced at the
 * top level rather than silently discarded.
 */
export function buildStepTree(steps: RunStep[]): StepTreeNode[] {
  const roots: StepTreeNode[] = [];
  const stack: StepTreeNode[] = [];
  for (const step of steps) {
    const node: StepTreeNode = { step, children: [] };
    if (step.parentNodeId == null) {
      stack.length = 0; // a top-level step closes every open region
      roots.push(node);
    } else {
      // Pop until the stack top is this step's container.
      while (stack.length > 0 && stack[stack.length - 1].step.nodeId !== step.parentNodeId) {
        stack.pop();
      }
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node);
      } else {
        roots.push(node); // container not found (truncated log) — don't lose the step
      }
    }
    stack.push(node); // every step may itself contain a nested region
  }
  return roots;
}

/** The two indexes a `parallel-branch` step is grouped and labelled by. */
export interface ParallelBranchIndex {
  /** Zero-based branch index; absent when the record carries none. */
  branch?: number;
  /** Zero-based iteration of the enclosing `loop` (the row); absent when there
   *  is no enclosing loop, or when the record never recorded it. */
  iteration?: number;
  /** `true` when the record was written by an engine that predates `branch`
   *  (see {@link parallelBranchIndex}). */
  legacy: boolean;
}

/**
 * Read a `parallel-branch` step's branch and loop row (objectui#7614).
 *
 * `iteration` has ONE meaning since objectstack#14414 (maintainer ruling A,
 * ADR-0087 entry `execution-step-iteration-single-valued`): the enclosing
 * loop's row. The branch index has its own key, `branch`, so a branch step of
 * a `parallel` inside a loop body carries both.
 *
 * A record written by an older engine is told apart by the record itself, not
 * by a date or version guess: a `parallel-branch` step with NO `branch` key.
 * The older engine's `parallel` executor tagged every branch region with
 * `iteration: i` and never wrote `branch`; since objectstack#15230 it tags
 * `branch: i`, and `runRegion`'s tagger writes `regionKind` and `branch` in the
 * same pass, so it cannot emit a `parallel-branch` step without `branch`. That
 * reading of the objectstack engine was taken when this was written; nothing in
 * this repository re-derives it. The spec alone would not decide it:
 * `ExecutionStepLogSchema` declares `branch` optional, with nothing tying it to
 * `regionKind`.
 *
 * Such a legacy step is read the way it was written: its `iteration` is the
 * BRANCH index, and its loop row is unknown (the older engine discarded it). It
 * is never read as a row and never defaulted to branch 0. This is the legacy
 * rule the ADR-0087 entry's acceptance criteria name.
 */
export function parallelBranchIndex(step: RunStep): ParallelBranchIndex {
  if (step.branch == null) return { branch: step.iteration, legacy: true };
  return { branch: step.branch, iteration: step.iteration, legacy: false };
}

/**
 * Human label for a body step's enclosing region (objectstack-ai/objectstack#1505). `loop-body` carries a
 * zero-based `iteration`, `parallel-branch` a zero-based `branch` plus the
 * enclosing loop's `iteration` when it has one (read by
 * {@link parallelBranchIndex}), each surfaced 1-based; `try`/`catch` carry only
 * the region kind. Returns `null` for a top-level step (no region grouping).
 */
export function regionLabel(step: RunStep, locale?: string): string | null {
  const { regionKind, iteration } = step;
  if (!regionKind) return null;
  switch (regionKind) {
    case 'loop-body':
      return iteration == null
        ? tr('engine.flowRuns.iteration', locale)
        : tFormat('engine.flowRuns.iterationN', locale, { n: iteration + 1 });
    case 'parallel-branch': {
      const idx = parallelBranchIndex(step);
      if (idx.branch == null) return tr('engine.flowRuns.branch', locale);
      return idx.iteration == null
        ? tFormat('engine.flowRuns.branchN', locale, { n: idx.branch + 1 })
        : tFormat('engine.flowRuns.branchNIterationM', locale, { n: idx.branch + 1, m: idx.iteration + 1 });
    }
    case 'try':
      return tr('engine.flowRuns.try', locale);
    case 'catch':
      return tr('engine.flowRuns.catch', locale);
    default:
      return iteration == null ? regionKind : `${regionKind} ${iteration + 1}`;
  }
}

/** Grouping key so consecutive body steps of the same iteration/branch/handler
 *  share one header. A `parallel-branch` step keys on its branch AND, when it
 *  has one, its loop row (objectui#7614); every other region keys on
 *  `iteration`. */
function regionSignature(step: RunStep): string {
  if (step.regionKind === 'parallel-branch') {
    const { branch, iteration, legacy } = parallelBranchIndex(step);
    return `parallel-branch#${legacy ? 'legacy:' : ''}branch=${branch ?? ''}#iteration=${iteration ?? ''}`;
  }
  return `${step.regionKind ?? ''}#${step.iteration ?? ''}`;
}

/** Split a container's children into consecutive runs that share a region label
 *  (an iteration, a branch, a try/catch handler), so each gets one header.
 *  Exposed for tests. */
export function groupChildren(children: StepTreeNode[], locale?: string): { label: string | null; items: StepTreeNode[] }[] {
  const groups: { label: string | null; items: StepTreeNode[] }[] = [];
  let sig: string | undefined;
  for (const child of children) {
    const s = regionSignature(child.step);
    if (groups.length === 0 || s !== sig) {
      groups.push({ label: regionLabel(child.step, locale), items: [child] });
      sig = s;
    } else {
      groups[groups.length - 1].items.push(child);
    }
  }
  return groups;
}

type LoadState = 'loading' | 'ready' | 'unavailable' | 'refused';

/** The server answered the runs read, and refused it: its sentence, verbatim. */
export interface FlowRunsRefusal {
  refused: string;
}

/**
 * Fetch the run history of a flow, of package `packageId` where known. `null`
 * where there is no answer to show: offline or aborted, 404 / 501 (plugin
 * absent, older backend), and a failure that carries no sentence. Any other
 * failure is the server's own words (a 409 naming the packages that hold the
 * name, a 403), and calling that engine silent would be wrong. Exposed for tests.
 */
export async function fetchFlowRuns(flowName: string, signal?: AbortSignal, packageId?: string): Promise<FlowRun[] | FlowRunsRefusal | null> {
  try {
    const res = await authFetch(
      `${apiBase()}/automation/${await flowDoorPath(flowName, packageId)}/runs?limit=25`,
      { credentials: 'include', headers: { 'Content-Type': 'application/json' }, signal },
    );
    if (res.status === 404 || res.status === 501) return null; // plugin absent or older backend
    if (!res.ok) {
      const refused = actionErrorDetail(await res.json().catch(() => null), '');
      return refused ? { refused } : null;
    }
    const payload = (await res.json()) as { data?: { runs?: FlowRun[] }; runs?: FlowRun[] };
    const runs = payload?.data?.runs ?? payload?.runs;
    return Array.isArray(runs) ? runs : null;
  } catch {
    return null; // offline / aborted
  }
}

interface StatusMeta {
  icon: React.ComponentType<{ className?: string }>;
  cls: string;
  labelKey: string;
}

const STATUS_META: Record<ExecutionStatus, StatusMeta> = {
  completed: { icon: CheckCircle2, cls: 'text-emerald-600 dark:text-emerald-400', labelKey: 'engine.flowRuns.status.completed' },
  failed: { icon: AlertCircle, cls: 'text-rose-600 dark:text-rose-400', labelKey: 'engine.flowRuns.status.failed' },
  paused: { icon: PauseCircle, cls: 'text-amber-600 dark:text-amber-400', labelKey: 'engine.flowRuns.status.paused' },
  running: { icon: Loader2, cls: 'text-sky-600 dark:text-sky-400', labelKey: 'engine.flowRuns.status.running' },
  cancelled: { icon: SkipForward, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.cancelled' },
  pending: { icon: Clock, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.pending' },
  timed_out: { icon: Clock, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.timedOut' },
  retrying: { icon: Clock, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.retrying' },
  refused: { icon: Clock, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.refused' },
  missed: { icon: Clock, cls: 'text-muted-foreground', labelKey: 'engine.flowRuns.status.missed' },
};

/** The word for each status a step can carry (`ExecutionStepLogSchema.status`, objectstack#44760). */
const STEP_STATUS_KEY: Record<ExecutionStepLog['status'], string> = {
  success: 'engine.flowRuns.stepStatus.success',
  failure: 'engine.flowRuns.stepStatus.failure',
  skipped: 'engine.flowRuns.stepStatus.skipped',
};

/** A step's status in words; one the spec does not name reads as it came. */
function stepStatusLabel(status: string, locale?: string): string {
  const key = (STEP_STATUS_KEY as Record<string, string | undefined>)[status];
  return key ? tr(key, locale) : status;
}

/**
 * A node type by the name its card has on the canvas; a type the client does
 * not list (`map`, a plugin's own) by the name the add-node menu shows, which
 * is the one the engine's descriptor carries (`palette`). A type no descriptor
 * names keeps its code.
 */
function nodeTypeLabel(type: string, palette: readonly PaletteItem[], locale?: string): string {
  const listed = type === 'start' || NODE_PALETTE.some((p) => p.type === type);
  return listed ? defaultNodeLabel(type, locale) : translateNodeLabel(type, locale, palette.find((p) => p.type === type)?.label);
}

/** Words for the record triggers the Start node binds but does not offer, by the hook events the spec reads from the token. */
const UNLISTED_RECORD_TRIGGER_KEY: Record<string, string> = {
  beforeInsert: 'engine.flowRuns.trigger.beforeCreate',
  beforeDelete: 'engine.flowRuns.trigger.beforeDelete',
  'beforeInsert,beforeUpdate': 'engine.flowRuns.trigger.beforeWrite',
};

/**
 * What started the run, in words: the flow header's word for the trigger kind,
 * else the Start node's own option for it (`record-after-create`). A record
 * token is matched by the hook events it binds, so `insert` reads as `create`.
 * Any other value reads as it came.
 */
function triggerLabel(type: string, locale?: string): string {
  const kind = translateFlowMeta('type', type, locale);
  if (kind !== type) return kind;
  if (type === 'record_change') return tr('engine.flowRuns.trigger.recordChange', locale);
  const options = localizeFlowFields('start', fieldsForNodeType('start'), locale).find((f) => f.id === 'triggerType')?.options;
  const events = String(recordChangeTriggerHookEvents(type));
  const option = options?.find((o) => o.value === type || (events && String(recordChangeTriggerHookEvents(o.value)) === events));
  if (option) return option.label;
  const key = UNLISTED_RECORD_TRIGGER_KEY[events];
  return key ? tr(key, locale) : type;
}

/** Resolve a run status to its icon, tone and localized label. Unknown statuses
 *  fall back to the raw status string (no key). */
/** Node id → the name the designer gives that node, at every depth. */
type NodeNames = ReadonlyMap<string, string>;

/**
 * The name of every node of the flow, at every depth: a body step runs a
 * region's node, so the walk is the spec's `collectFlowGraphs`. Each name is
 * {@link flowNodeDisplayName}'s (objectui#13143). A step whose node is not in
 * the flow any more (deleted since the run) has no name here and reads as its
 * id.
 */
function flowNodeNames(nodes: readonly unknown[] | undefined, locale?: string): NodeNames {
  const names = new Map<string, string>();
  if (!nodes?.length) return names;
  const graphs = collectFlowGraphs({ nodes, edges: [] } as Parameters<typeof collectFlowGraphs>[0]);
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      if (typeof node.id === 'string' && node.id && !names.has(node.id)) names.set(node.id, flowNodeDisplayName(node, locale));
    }
  }
  return names;
}

/**
 * A completed run says so in green only if every step of it worked. One that
 * went on past a failed step (`strategy: 'continue_on_error'`, a `fault` edge,
 * a `try_catch`) is amber and says how many failed.
 */
function runMeta(run: FlowRun, locale?: string) {
  const failed = run.summary?.failed ?? 0;
  if (run.status !== 'completed' || failed < 1) return statusMeta(run.status, locale);
  return {
    icon: AlertCircle,
    cls: 'text-amber-600 dark:text-amber-400',
    label: tFormat('engine.flowRuns.status.completedWithFailures', locale, { count: failed }),
  };
}

function statusMeta(status: string, locale?: string) {
  const meta = (STATUS_META as Record<string, StatusMeta | undefined>)[status];
  if (meta) return { icon: meta.icon, cls: meta.cls, label: tr(meta.labelKey, locale) };
  return { icon: Clock, cls: 'text-muted-foreground', label: status };
}

/**
 * `displayLocale` is the session's DISPLAY locale (`useDisplayLocale()`), not
 * the `locale` the rows thread for their UI strings (objectui#9909). The zone
 * and the clock are the shared timestamp face's: the display zone, as a
 * `datetime` cell, so a run and its record name one moment alike. A value that
 * is not a time is shown as it came.
 */
function fmtTime(iso: string | undefined, displayLocale: string): string {
  if (!iso) return '—';
  return Number.isNaN(Date.parse(iso)) ? iso : formatDateTimeStamp(iso, { locale: displayLocale });
}

function fmtDuration(ms?: number): string | null {
  if (ms == null) return null;
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 60_000)}m`;
}

function StepRow({ step, depth = 0, locale, names, palette }: { step: RunStep; depth?: number; locale?: string; names: NodeNames; palette: readonly PaletteItem[] }) {
  const cls =
    step.status === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : step.status === 'failure'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-muted-foreground';
  const stepErr = errorText(step.error);
  const name = names.get(step.nodeId) ?? step.nodeId;
  const type = step.nodeType ? nodeTypeLabel(step.nodeType, palette, locale) : '';
  // objectstack-ai/objectstack#3407: advisory warnings are amber and never recolor the status — a step
  // that legally stripped a write is still a `success`, just not silent. The
  // status badge keeps its tone; the ⚠ marker and the amber sub-lines below
  // carry the "your write didn't fully land" signal.
  const warnings = Array.isArray(step.warnings)
    ? step.warnings.filter((w): w is string => typeof w === 'string' && w.length > 0)
    : [];
  return (
    <>
      <li className="flex flex-wrap items-baseline gap-x-1.5 py-0.5" style={depth ? { paddingLeft: depth * 12 } : undefined}>
        <span className={cn('shrink-0 text-3xs font-semibold', cls)}>{stepStatusLabel(step.status, locale)}</span>
        <span className="truncate font-mono text-[10px]" title={step.nodeId}>{name}</span>
        {/* A node nobody named reads as its type already: once is enough. */}
        {type && type.toLowerCase() !== name.toLowerCase() && <span className="shrink-0 text-3xs text-muted-foreground">{type}</span>}
        {warnings.length > 0 && (
          <AlertTriangle aria-hidden className="h-2.5 w-2.5 shrink-0 text-amber-600 dark:text-amber-400" />
        )}
        {fmtDuration(step.durationMs) && (
          <span className="ms-auto shrink-0 text-[9px] text-muted-foreground">{fmtDuration(step.durationMs)}</span>
        )}
        {stepErr && (
          <span className="min-w-0 truncate text-[9px] text-rose-600" title={stepErr}>
            {stepErr}
          </span>
        )}
      </li>
      {warnings.map((w, i) => (
        <li
          key={i}
          className="flex items-baseline gap-1 py-0.5 text-amber-700 dark:text-amber-400"
          style={{ paddingLeft: (depth + 1) * 12 }}
        >
          <AlertTriangle aria-hidden className="h-2.5 w-2.5 shrink-0 self-center" />
          <span className="min-w-0 break-words text-[9px]" title={w}>
            {w}
          </span>
        </li>
      ))}
    </>
  );
}

/** Header for a run of body steps in one iteration / branch / try-catch handler. */
function RegionHeader({ label, depth }: { label: string; depth: number }) {
  return (
    <li
      className="flex items-center gap-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground/80"
      style={{ paddingLeft: depth * 12 }}
    >
      <span aria-hidden className="text-muted-foreground/50">
        ↳
      </span>
      {label}
    </li>
  );
}

/** Render a step and, nested beneath it, its structured-region body steps —
 *  grouped by iteration / branch / handler (objectstack-ai/objectstack#1505). Recurses for nested regions. */
function StepNode({ node, depth, locale, names, palette }: { node: StepTreeNode; depth: number; locale?: string; names: NodeNames; palette: readonly PaletteItem[] }) {
  const groups = node.children.length > 0 ? groupChildren(node.children, locale) : [];
  return (
    <>
      <StepRow step={node.step} depth={depth} locale={locale} names={names} palette={palette} />
      {groups.map((g, gi) => (
        <React.Fragment key={gi}>
          {g.label != null && <RegionHeader label={g.label} depth={depth + 1} />}
          {g.items.map((child, ci) => (
            <StepNode
              key={`${child.step.nodeId}#${ci}`}
              node={child}
              depth={g.label != null ? depth + 2 : depth + 1}
              locale={locale}
              names={names}
              palette={palette}
            />
          ))}
        </React.Fragment>
      ))}
    </>
  );
}

function RunRow({ run, locale, names, palette }: { run: FlowRun; locale?: string; names: NodeNames; palette: readonly PaletteItem[] }) {
  const displayLocale = useDisplayLocale();
  const [open, setOpen] = React.useState(false);
  const meta = runMeta(run, locale);
  const Icon = meta.icon;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const runErr = errorText(run.error);
  return (
    <li className="rounded border bg-background">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 p-1.5 text-start"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
        )}
        <Icon className={cn('h-3.5 w-3.5 shrink-0', meta.cls, run.status === 'running' && 'animate-spin')} />
        <span className={cn('shrink-0 text-[10px] font-semibold', meta.cls)}>{meta.label}</span>
        <span className="min-w-0 truncate text-[10px] text-muted-foreground" title={run.id}>
          {fmtTime(run.startedAt, displayLocale)}
        </span>
        {fmtDuration(run.durationMs) && (
          <span className="ms-auto shrink-0 text-[10px] text-muted-foreground">{fmtDuration(run.durationMs)}</span>
        )}
      </button>
      {open && (
        <div className="border-t px-2 py-1.5">
          <div className="pb-1 font-mono text-[9px] text-muted-foreground" title={run.id}>
            {tFormat('engine.flowRuns.runId', locale, { id: run.id })}
            {run.trigger?.type && ` · ${tFormat('engine.flowRuns.trigger', locale, { type: triggerLabel(run.trigger.type, locale) })}`}
          </div>
          {runErr && (
            <div className="pb-1 text-[10px] text-rose-600">{runErr}</div>
          )}
          {steps.length === 0 ? (
            <EmptyDescription className="text-[10px] italic">{tr('engine.flowRuns.noSteps', locale)}</EmptyDescription>
          ) : (
            <ul>
              {buildStepTree(steps).map((node, i) => (
                <StepNode key={`${node.step.nodeId}#${i}`} node={node} depth={0} locale={locale} names={names} palette={palette} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** The listed runs. Asks for the palette here, so a panel with no run to show asks the engine for no names. */
function RunList({ runs, locale, names }: { runs: FlowRun[]; locale?: string; names: NodeNames }) {
  const palette = useFlowNodePalette();
  return (
    <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
      {runs.map((r) => (
        <RunRow key={r.id} run={r} locale={locale} names={names} palette={palette} />
      ))}
    </ul>
  );
}

export function FlowRunsPanel({
  flowName,
  packageId,
  nodes,
  locale,
  published,
}: {
  flowName: string;
  /**
   * objectstack#42773 — the package whose flow this is. Two packages may each
   * hold a flow of the name, and only this tells whose runs to list.
   */
  packageId?: string;
  /** The flow's `nodes`, so a step reads by its node's name (objectui#13143). */
  nodes?: readonly unknown[];
  locale?: string;
  /**
   * objectstack#34818 — whether the flow has a published version, as the host
   * knows it. `false`: the flow never ran, so the panel says how runs come to
   * be listed and asks the engine nothing. `true`: a failed read is the
   * engine's alone. Absent (a host that does not know): the one sentence that
   * names both causes, as before.
   */
  published?: boolean;
}) {
  const names = React.useMemo(() => flowNodeNames(nodes, locale), [nodes, locale]);
  const [runs, setRuns] = React.useState<FlowRun[]>([]);
  const [state, setState] = React.useState<LoadState>('loading');
  const [refusal, setRefusal] = React.useState('');
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    if (published === false) return;
    const controller = new AbortController();
    let alive = true;
    setState('loading');
    (async () => {
      const result = await fetchFlowRuns(flowName, controller.signal, packageId);
      if (!alive) return;
      if (result === null) setState('unavailable');
      else if (!Array.isArray(result)) {
        setRefusal(result.refused);
        setState('refused');
      } else {
        setRuns(result);
        setState('ready');
      }
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [flowName, packageId, reloadKey, published]);

  if (published === false) {
    return (
      <div className="flex h-full flex-col p-3 text-xs">
        <div className="flex items-center gap-1.5 pb-2 font-medium text-muted-foreground">
          <Clock className="h-3 w-3" /> {tr('engine.flowRuns.title', locale)}
        </div>
        <EmptyDescription className="text-xs italic" data-testid="flow-runs-unpublished">
          {tr('engine.flowRuns.unpublished', locale)}
        </EmptyDescription>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col p-3 text-xs">
      <div className="flex items-center gap-1.5 pb-2 font-medium text-muted-foreground">
        <Clock className="h-3 w-3" /> {tr('engine.flowRuns.title', locale)}
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          title={tr('engine.flowRuns.refresh', locale)}
          aria-label={tr('engine.flowRuns.refresh', locale)}
          className="ms-auto rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <RefreshCw className={cn('h-3 w-3', state === 'loading' && 'animate-spin')} />
        </button>
      </div>
      {state === 'unavailable' ? (
        <div className="italic text-muted-foreground" data-testid="flow-runs-unavailable">
          {tr(published ? 'engine.flowRuns.engineOffline' : 'engine.flowRuns.unavailable', locale)}
        </div>
      ) : state === 'refused' ? (
        <div className="break-words italic text-muted-foreground" data-testid="flow-runs-refused">
          {refusal}
        </div>
      ) : state === 'ready' && runs.length === 0 ? (
        <EmptyDescription className="text-xs italic">{tr('engine.flowRuns.empty', locale)}</EmptyDescription>
      ) : (
        <RunList runs={runs} locale={locale} names={names} />
      )}
    </div>
  );
}
