// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowPreview — read-only summary of a Flow metadata draft.
 *
 * A full DAG canvas lives in `@object-ui/plugin-designer` and would
 * pull in ReactFlow + its deps every time the metadata-admin loads,
 * which is too heavy for a glance-preview. Instead we render:
 *
 *   1. A header strip with trigger / status / runAs / version — the trigger
 *      the Start node declares, and the status the deployment reports
 *      (objectui#11779).
 *   2. A topologically ordered step list inferred from `nodes` +
 *      `edges`. Each step shows label, action type, branch markers,
 *      and outgoing edge conditions so authors can sanity-check the
 *      logic without launching the designer.
 *   3. A variables side panel listing declared flow variables.
 *
 * The renderer is defensive — drafts may be mid-edit with dangling
 * edges or duplicate node ids; we never throw, we just degrade.
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { resolveFlowTriggerKind } from '@objectstack/spec/automation';
import {
  AlertCircle,
  Bug,
  CircleDot,
  GitBranch,
  History,
  PanelRight,
  Plus,
  Settings2,
  Variable,
  Zap,
} from 'lucide-react';
import type { MetadataPreviewProps, MetadataSelection } from '../preview-registry.js';
import { PreviewShell, PreviewMessage, PreviewErrorBoundary } from './PreviewShell.js';
import { appendArray } from '../inspectors/_shared.js';
import { useObjectCatalog, type ObjectCatalogEntry } from '../inspectors/ObjectPicker.js';
import { FORMER_CONTINUE_STRATEGY } from '../inspectors/FlowSettingsInspector.js';
import { t as tr, tFormat, translateFlowMeta } from '../i18n.js';
import { FlowCanvas } from './FlowCanvas.js';
import { FlowLabelTranslationsProvider, useFlowLabelTranslations, type FlowLabelTranslations } from './flow-label-translations.js';
import { defaultNodeLabel, flowEdgeDisplayName, flowNodeDisplayName } from './flow-canvas-parts.js';
import { edgeKey, type FlowDesignerEdge, type FlowDesignerNode } from './flow-canvas-layout.js';
import { NESTED_NODE_KIND, parseNestedNodeId, encodeNestedNodeId, locateFlowNode } from '../inspectors/flow-nested-selection.js';
import { FlowSimulatorPanel } from './FlowSimulatorPanel.js';
import { FlowRunsPanel } from './FlowRunsPanel.js';
import { FlowVariablesPanel } from './FlowVariablesPanel.js';
import { ProblemsPanel } from './ProblemsPanel.js';
import {
  FlowRegistrationContext,
  FlowRuntimeContext,
  buildFlowProblems,
  deriveFlowRunStatus,
  deriveInvalidElements,
  describeFlowRunStatus,
  freshNodeId,
  type FlowProblem,
  type FlowRunStatus,
  type FlowRunStatusView,
} from './flow-problems.js';
import { useConnectorRegistry } from '../inspectors/connector-input-fields.js';
import { hasCommittedConnectorAction } from '../inspectors/flow-scope.js';
import { fieldsForNodeType, localizeFlowFields } from '../inspectors/flow-node-config.js';

/**
 * This preview reads the draft's nodes and edges and hands them straight to
 * {@link FlowCanvas}, so it reads them as the canvas's own types rather than
 * restating the shapes. It used to restate both — the edge including a
 * `condition` typed `string | { source?: string }`, an envelope the spec's
 * `FlowEdgeSchema` rejects for want of `dialect`; the node including a
 * `ui?: { x?: number; y?: number }` geometry key the spec's `.strict()`
 * `FlowNodeSchema` rejects outright (objectui#3172). Two copies of one shape is
 * how the wrong one survives being fixed (objectui#3202).
 */
type FlowNode = FlowDesignerNode;
type FlowEdge = FlowDesignerEdge;

/** The sections a host's tab row offers over one flow (objectui#12454). */
export type FlowPreviewSection = 'canvas' | 'variables' | 'runs' | 'problems' | 'debug';

/** The problem count a host's Problems tab carries: all of them, and how many are errors. */
export interface FlowProblemTally {
  count: number;
  errors: number;
}

/**
 * Host chrome for the flow preview (objectui#12454).
 *
 * A host whose own item header already carries the flow's meta and a tab row
 * over {@link FlowPreviewSection} — the Studio's Automations pillar — provides
 * this. The preview then draws no info bar and no frame of its own, and shows
 * the section the host's tab row has open: the canvas; the variables, the run
 * history or the problem list as the section's body; or the canvas with the
 * debug simulator beside it, since the simulator paints its run on the canvas.
 *
 * Without it — the metadata-admin designer, which has no item header — the
 * preview is as it was: its info bar holds the meta pills and the Variables,
 * Runs, Problems and Debug buttons, each opening a panel beside the canvas.
 */
export interface FlowPreviewChrome {
  section: FlowPreviewSection;
  /** Open a section. Picking a problem in the Problems body opens the canvas on the element it reveals. */
  onSectionChange: (section: FlowPreviewSection) => void;
  /**
   * Receives the problem tally for the host's Problems tab. Called from an
   * effect keyed on the tally's numbers and on this function, so hand in a
   * state setter (whose identity React keeps), never a fresh closure.
   */
  onProblemsChange: (tally: FlowProblemTally) => void;
  /**
   * objectstack#34818 — whether the open flow has a published version, as the
   * host read it; the Runs body says "publish to see runs" for `false` and
   * names the engine alone for `true`. Absent: the host does not know.
   */
  published?: boolean;
  /**
   * objectstack#34818 — where the Debug section's simulator goes when the host
   * keeps its right column elsewhere (Studio's right slot): the simulator is
   * drawn there, in the Configuration's place, and the section keeps the
   * canvas alone. Absent or `null`: the simulator sits beside the canvas.
   */
  debugTarget?: HTMLElement | null;
}

const FlowPreviewChromeContext = React.createContext<FlowPreviewChrome | null>(null);

/** Provides {@link FlowPreviewChrome} to the flow preview below it. */
export function FlowPreviewChromeProvider({ value, children }: { value: FlowPreviewChrome; children?: React.ReactNode }) {
  return <FlowPreviewChromeContext.Provider value={value}>{children}</FlowPreviewChromeContext.Provider>;
}

/**
 * objectui#12488 — what a host's own inspector header says for a flow
 * selection, when it frames the flow inspectors itself (Studio's Configuration
 * aside, under `InspectorShellHostProvider`): the eyebrow names the kind — a
 * node with its type's display name ("Node · Decision"), or a connection — and
 * the title is the one the inspector's own header would show (the node's label
 * or id; the connection's `source → target`, each end by its node's name).
 *
 * An `approval` node's title is its step label in the viewer's language when
 * the package bundle carries one (`translations`, see
 * `flow-label-translations.tsx`); `source` is then the authored label, which
 * the header shows beside it, since Studio is where that label is authored.
 */
export function flowSelectionHeading(
  draft: Record<string, unknown>,
  selection: MetadataSelection,
  locale?: string,
  translations?: FlowLabelTranslations,
): { eyebrow: string; title: string; source?: string } {
  if (selection.kind === 'edge') {
    const edges = Array.isArray(draft.edges) ? (draft.edges as FlowDesignerEdge[]) : [];
    const edge = edges.find((e, i) => edgeKey(e, i) === selection.id);
    return {
      eyebrow: tr('engine.inspector.flowEdge.kind', locale),
      // Each end by its node's name (objectui#13143), read off the edge, as
      // `FlowEdgeInspector` titles it.
      title: edge
        ? flowEdgeDisplayName(edge, Array.isArray(draft.nodes) ? draft.nodes : [], locale)
        : (selection.label ?? selection.id),
    };
  }
  const kind = tr('engine.inspector.flowNode.kind', locale);
  const node = locateFlowNode(draft, selection)?.node;
  if (!node) {
    const nested = selection.kind === NESTED_NODE_KIND ? parseNestedNodeId(selection.id) : null;
    return { eyebrow: kind, title: selection.label ?? nested?.nodeId ?? selection.id };
  }
  const type = typeof node.type === 'string' ? node.type : '';
  const authored = (typeof node.label === 'string' && node.label) || node.id;
  const translated = translations?.stepLabel(node);
  return {
    eyebrow: type ? `${kind} · ${defaultNodeLabel(type, locale)}` : kind,
    title: translated ?? authored,
    ...(translated !== undefined && translated !== authored ? { source: authored } : {}),
  };
}

/**
 * A {@link flowSelectionHeading}'s title as a host's inspector header draws
 * it: the title, and under it the authored label when a translation stands in
 * for it.
 */
export function FlowSelectionTitle({ heading, locale }: { heading: { title: string; source?: string }; locale?: string }) {
  if (heading.source === undefined) return <>{heading.title}</>;
  return (
    <>
      {heading.title}
      <span data-testid="flow-selection-source" className="block truncate text-xs font-normal text-muted-foreground">
        {tFormat('engine.inspector.flowNode.sourceLabel', locale, { label: heading.source })}
      </span>
    </>
  );
}

/**
 * The header's Trigger pill (objectui#11779): the trigger the engine arms this
 * flow on, read from its Start node by the spec's own resolver
 * (`resolveFlowTriggerKind`, the authoring-time mirror of the engine's binding
 * resolution, in the engine's precedence). The flow-level `type` used to be
 * shown instead, so a record-triggered flow read "autolaunched".
 *
 *   - a record trigger reads as its event (the Start node's `triggerType`, e.g.
 *     "Record updated"), with the object it watches;
 *   - a time-relative sweep reads as one, with the object it sweeps;
 *   - a schedule (a `schedule` cadence on the Start node, or `type: 'schedule'`)
 *     and an inbound API hook each read as that kind;
 *   - a flow the resolver finds no trigger on — a manual / autolaunched Start,
 *     a screen flow — falls back to the flow's `type`, as before.
 *
 * The words are the Start node inspector's own option labels for the same
 * tokens (`flow-node-config`), localized the way the inspector localizes them,
 * so the header and the inspector name one trigger one way.
 *
 * The object reads as its label (objectui#13056), from the catalog the Start
 * node's object picker reads; while the catalog loads, when it fails, or for
 * an object it does not label, the name is the text.
 */
function flowTriggerLabel(
  d: Record<string, unknown>,
  nodes: FlowNode[],
  objects: readonly ObjectCatalogEntry[],
  locale?: string,
): string {
  const kind = resolveFlowTriggerKind(d);
  if (!kind) return translateFlowMeta('type', String(d.type ?? 'autolaunched'), locale);
  const config = nodes.find((n) => n?.type === 'start')?.config ?? {};
  // A record kind means the Start node's `triggerType` IS a `record-*` token —
  // the resolver read it to answer.
  const token = kind === 'record_change' ? String(config.triggerType) : kind;
  const options = localizeFlowFields('start', fieldsForNodeType('start'), locale).find((f) => f.id === 'triggerType')?.options;
  const label = options?.find((o) => o.value === token)?.label ?? token;
  const sweep = config.timeRelative as { object?: unknown } | undefined;
  const object =
    kind === 'record_change'
      ? config.objectName
      : kind === 'time_relative'
        ? (typeof sweep?.object === 'string' ? sweep.object : config.objectName)
        : undefined;
  if (typeof object !== 'string' || !object) return label;
  return `${label} · ${objects.find((o) => o.name === object)?.label || object}`;
}

/** The catalog before it answered, or when it failed: one stable empty list. */
const NO_OBJECTS: ObjectCatalogEntry[] = [];

/**
 * The flow's meta — Trigger, Status, Run as, version and, when set, On error —
 * as the designer's info bar shows it and as the Studio's item header shows it
 * (objectui#12454). One component, so the two read one trigger and one run
 * status the same way (objectui#11779). `bar` keeps the info bar's glyphs;
 * `header` drops them and separates the items with dots, at the header's meta
 * size. Each item keeps its `Label:` caption and its value as sibling spans.
 *
 * objectstack#36745 — the header row gives way item by item, never all at
 * once. Every item keeps its whole text; when the row cannot hold them all,
 * they drop from the end (On error, then version, then Run as), and the row's
 * hover text names each dropped item's whole `Label: value`. Status leads and
 * never drops (objectstack#42846): the header keeps room for it, since a flow
 * that is switched on and still cannot run says so there. The row never wraps,
 * so the header keeps its height. (It replaces objectui#13135's shrinking grid, whose columns all
 * gave way together: with the property panel open every item read as one
 * character.) See {@link FlowMetaHeaderRow}.
 */
export function FlowMetaPills({
  draft,
  runStatus,
  locale,
  variant = 'bar',
}: {
  draft: Record<string, unknown>;
  runStatus: FlowRunStatus;
  locale?: string;
  variant?: 'bar' | 'header';
}) {
  const nodes = Array.isArray(draft.nodes) ? (draft.nodes as FlowNode[]) : [];
  const runView = describeFlowRunStatus(runStatus, locale);
  const runAs = String(draft.runAs ?? 'user');
  const version = draft.version != null ? String(draft.version) : undefined;
  const errorStrategy = (draft.errorHandling as { strategy?: unknown } | undefined)?.strategy;
  // The former `continue` never took effect: such a flow stops at a failed step
  // until its owner chooses again (`FlowSettingsInspector` asks).
  const onError = errorStrategy === FORMER_CONTINUE_STRATEGY
    ? 'fail'
    : typeof errorStrategy === 'string' && errorStrategy ? errorStrategy : undefined;
  const header = variant === 'header';
  const catalog = useObjectCatalog();
  const trigger = flowTriggerLabel(draft, nodes, catalog.status === 'loaded' ? catalog.data : NO_OBJECTS, locale);
  // `whole` is the item's whole text, which the header row's hover text names
  // when the item has given way (objectstack#36745).
  const items: Array<{ key: string; whole: string; node: React.ReactNode }> = [];
  const add = (key: string, whole: string, node: React.ReactElement) => items.push({ key, whole, node });
  const triggerLabel = tr('engine.flowPreview.pill.trigger', locale);
  const statusLabel = tr('engine.flowPreview.pill.status', locale);
  const runAsLabel = tr('engine.flowPreview.pill.runAs', locale);
  const runAsValue = translateFlowMeta('runAs', runAs, locale);
  add(
    'trigger',
    `${triggerLabel}: ${trigger}`,
    <Pill
      key="trigger"
      icon={header ? undefined : Zap}
      label={triggerLabel}
      value={trigger}
      compact={header}
    />,
  );
  add(
    'status',
    `${statusLabel}: ${runView.label}`,
    <Pill
      key="status"
      icon={header ? undefined : CircleDot}
      label={statusLabel}
      value={runView.label}
      tone={runView.tone}
      title={runView.title}
      compact={header}
    />,
  );
  add(
    'runAs',
    `${runAsLabel}: ${runAsValue}`,
    <Pill key="runAs" icon={header ? undefined : Settings2} label={runAsLabel} value={runAsValue} compact={header} />,
  );
  if (version) {
    add(
      'version',
      `v${version}`,
      header ? <span key="version">v{version}</span> : <Pill key="version" label="v" value={version} />,
    );
  }
  if (onError) {
    const onErrorLabel = tr('engine.flowPreview.pill.onError', locale);
    const onErrorValue = translateFlowMeta('onError', onError, locale);
    add(
      'onError',
      `${onErrorLabel}: ${onErrorValue}`,
      <Pill
        key="onError"
        icon={header ? undefined : GitBranch}
        label={onErrorLabel}
        value={onErrorValue}
        compact={header}
      />,
    );
  }
  if (!header) return <>{items.map((item) => item.node)}</>;
  // objectstack#42846 — Status leads in the header: it is the item that stays.
  return (
    <FlowMetaHeaderRow
      items={[...items.filter((item) => item.key === 'status'), ...items.filter((item) => item.key !== 'status')]}
    />
  );
}

/**
 * objectstack#36745 — how many of the header's meta items the row shows, from
 * the front: as many whole items as fit `available`, each item's `widths`
 * entry being its whole width with its leading separator. The first (Status,
 * objectstack#42846) always counts: the header keeps its width. A half-pixel
 * of slack absorbs the fractional widths a browser reports.
 */
export function fitFlowMetaItems(widths: readonly number[], available: number): number {
  let used = 0;
  let shown = 0;
  for (const width of widths) {
    if (used + width > available + 0.5) break;
    used += width;
    shown += 1;
  }
  return Math.max(shown, Math.min(1, widths.length));
}

/**
 * objectstack#36745 — the header's meta row. Every item is laid out whole, in
 * order, each after its `·` separator; the row takes the meta slot's width and
 * clips. After each render and on every resize it measures each item's own
 * width and the row's, keeps the first {@link fitFlowMetaItems} items, and
 * makes the rest invisible (still laid out, so still measured: an item that
 * fits again comes back when the row widens). The row's hover text names each
 * hidden item's whole text, one per line; with nothing hidden it has none.
 *
 * objectstack#42846 — the first item (Status) never hides. It carries
 * `data-studio-meta-keep`, and the item header keeps its width in the title
 * row (`STUDIO_ITEM_META_FOLD`): the slot's least width is this row's
 * min-content, so the other items sit in a box that adds nothing to it.
 */
function FlowMetaHeaderRow({ items }: { items: ReadonlyArray<{ key: string; whole: string; node: React.ReactNode }> }) {
  const rowRef = React.useRef<HTMLSpanElement | null>(null);
  const [shown, setShown] = React.useState(items.length);
  const fit = React.useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const widths = Array.from(row.querySelectorAll('[data-meta-item]'), (el) => el.getBoundingClientRect().width);
    setShown(fitFlowMetaItems(widths, row.getBoundingClientRect().width));
  }, []);
  // Every render: an item's text can change without the row resizing.
  React.useLayoutEffect(fit);
  React.useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [fit]);
  const dropped = items.slice(shown).map((item) => item.whole);
  const draw = (item: (typeof items)[number], i: number) => (
    <span
      key={item.key}
      data-meta-item={item.key}
      data-studio-meta-keep={i === 0 ? '' : undefined}
      aria-hidden={i < shown ? undefined : true}
      className={`inline-flex shrink-0 items-center gap-x-1.5${i > 0 ? ' ps-1.5' : ''}${i < shown ? '' : ' invisible'}`}
    >
      {i > 0 && (
        <span aria-hidden className="text-muted-foreground/50">
          ·
        </span>
      )}
      {item.node}
    </span>
  );
  return (
    <span
      ref={rowRef}
      data-testid="flow-meta-row"
      data-shown={shown}
      title={dropped.length ? dropped.join('\n') : undefined}
      className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap"
    >
      {items.slice(0, 1).map(draw)}
      <span className="flex w-0 grow items-center overflow-hidden">{items.slice(1).map((item, i) => draw(item, i + 1))}</span>
    </span>
  );
}

interface FlowVariable {
  name: string;
  type?: string;
  defaultValue?: unknown;
  description?: string;
  isInput?: boolean;
  isOutput?: boolean;
}

export function FlowPreview({ packageId, draft, editing, selection, onSelectionChange, onPatch, locale, diagnostics }: MetadataPreviewProps) {
  const d = draft as Record<string, unknown>;
  // Memoized so hook deps (validation memo, handleAddNode) get a stable array
  // reference across renders instead of a fresh `[]`/cast each time.
  const nodes = React.useMemo<FlowNode[]>(() => (Array.isArray(d.nodes) ? (d.nodes as FlowNode[]) : []), [d.nodes]);
  const edges = React.useMemo<FlowEdge[]>(() => (Array.isArray(d.edges) ? (d.edges as FlowEdge[]) : []), [d.edges]);
  const variables: FlowVariable[] = Array.isArray(d.variables) ? (d.variables as FlowVariable[]) : [];

  // objectui#11779 — the host's runtime row for this flow (see
  // `FlowRuntimeContext`): the ONE run status the header's Status pill and the
  // Problems panel show, derived as the host's rail derives it. Read before the
  // empty-flow return below, so the hook order never depends on the draft.
  const runtime = React.useContext(FlowRuntimeContext);
  // objectui#12349 — and the engine's registration verdict, which decides a
  // refused or unregistered flow's status (the stored `status` stays as read).
  const registration = React.useContext(FlowRegistrationContext);
  const runStatus = deriveFlowRunStatus(runtime, d.status, registration);
  // The node cards name the object a node works on by its label.
  const objectCatalog = useObjectCatalog();
  const objectLabels = React.useMemo(
    () =>
      new Map(
        (objectCatalog.status === 'loaded' ? objectCatalog.data : NO_OBJECTS).flatMap((o) =>
          o.label ? [[o.name, o.label] as const] : [],
        ),
      ),
    [objectCatalog],
  );
  // objectui#12454 — a host that carries the meta and the tab row itself.
  const chrome = React.useContext(FlowPreviewChromeContext);

  const designMode = !!(editing && onSelectionChange);
  const canEdit = designMode && !!onPatch;
  const selectedId = selection && selection.kind === 'node' ? selection.id : null;
  const selectedEdgeId = selection && selection.kind === 'edge' ? selection.id : null;
  // #2670 Phase 3: a nested-node selection carries an encoded container path in
  // the flat selection id. Decode it HERE — FlowPreview is the only place that
  // speaks the codec; the canvas only ever handles the structured path.
  const selectedNestedPath = React.useMemo(
    () => (selection && selection.kind === NESTED_NODE_KIND ? parseNestedNodeId(selection.id) : null),
    [selection],
  );

  const [showDebug, setShowDebug] = React.useState(false);
  // Variables panel is opt-in: opening a flow should show the full-width canvas,
  // not a mostly-empty side panel (most flows declare no variables).
  const [showVars, setShowVars] = React.useState(false);
  const [showRuns, setShowRuns] = React.useState(false);
  const [showProblems, setShowProblems] = React.useState(false);
  const [runHL, setRunHL] = React.useState<{
    activeNodeId: string | null;
    visitedNodeIds: string[];
    traversedEdgeIds: string[];
  } | null>(null);

  // Unified problem list (structural + server `_diagnostics`) is the SINGLE
  // source for every validation surface — the clickable inline banner, the
  // per-element badges, the red error ring/stroke, and the Problems panel.
  // Recomputed from the live draft so they all clear as the author fixes each issue.
  // The runtime connector registry is read the way the inspectors read it —
  // only when the draft holds a committed `connector_action` — so the
  // expression scan judges that action's declared output keys in scope
  // downstream, as the inspectors do (objectui#11085).
  const connectors = useConnectorRegistry(hasCommittedConnectorAction(d));
  const problems = React.useMemo<FlowProblem[]>(
    () => buildFlowProblems({ nodes, edges, serverDiagnostics: diagnostics, variables, locale, connectors }),
    [nodes, edges, diagnostics, d.variables, locale, connectors],
  );
  const errorCount = problems.filter((p) => p.level === 'error').length;
  // objectui#12454 — the host's Problems tab carries the count. Keyed on the
  // two numbers and the host's setter, never on the memoised list (AGENTS.md #10).
  const reportProblems = chrome?.onProblemsChange;
  React.useEffect(() => {
    reportProblems?.({ count: problems.length, errors: errorCount });
  }, [reportProblems, problems.length, errorCount]);
  // Red error ring/stroke derived from the same list (errors only; a cycle
  // paints its whole loop) — no second validateFlowDraft pass.
  const { invalidNodeIds, invalidEdges } = React.useMemo(
    () => deriveInvalidElements(problems),
    [problems],
  );

  // "Reveal" handshake with the canvas: a changing nonce pans to the element.
  const [reveal, setReveal] = React.useState<{ target: FlowProblem['target']; nonce: number } | null>(null);
  const selectedKey = selectedId ? `node:${selectedId}` : (selectedEdgeId ?? null);
  const handleSelectProblem = React.useCallback(
    (p: FlowProblem) => {
      if (p.target.kind === 'node') {
        // Destructure before the .find() closure — TS drops the union narrowing
        // of `p.target` inside a nested callback, so capture nodeId as a string.
        const { nodeId } = p.target;
        const node = nodes.find((n) => n.id === nodeId);
        // Named by the designer's one rule (objectui#13200), as the canvas and inspectors name it.
        onSelectionChange?.({ kind: 'node', id: nodeId, label: node ? flowNodeDisplayName(node, locale) : nodeId });
      } else if (p.target.kind === 'edge') {
        onSelectionChange?.({ kind: 'edge', id: p.target.edgeKey, label: flowEdgeDisplayName(p.target, nodes, locale) });
      }
      setReveal((r) => ({ target: p.target, nonce: (r?.nonce ?? 0) + 1 }));
    },
    [nodes, onSelectionChange, locale],
  );

  // objectui#11772 — this editing session's memory of node ids: every id it
  // has seen on a node or at either end of an edge. A node removed earlier in
  // the session — its edges gone with it, so the draft no longer names it
  // anywhere — is still never minted again: a fresh node never takes over an
  // identity the author has already seen on another node. The session is this
  // preview's mount (Studio remounts it when another flow is opened). The
  // ledger is written after each render commits and read only when a node is
  // added, by `mintNodeId`, which also takes the current draft's ids directly
  // (`freshNodeId`), so a render whose effect has not run yet loses nothing.
  // Keyed on the draft's own arrays, never on the memoised `nodes` / `edges`
  // (AGENTS.md #10); recording is idempotent, so an extra run changes nothing.
  const seenNodeIds = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    const seen = seenNodeIds.current;
    // Read as defensively as the rest of this preview: a mid-edit draft may
    // hold a hole or a half-written edge, and nothing here may throw on it.
    for (const n of Array.isArray(d.nodes) ? (d.nodes as Array<{ id?: unknown } | null>) : []) {
      if (typeof n?.id === 'string') seen.add(n.id);
    }
    for (const e of Array.isArray(d.edges) ? (d.edges as Array<{ source?: unknown; target?: unknown } | null>) : []) {
      if (typeof e?.source === 'string') seen.add(e.source);
      if (typeof e?.target === 'string') seen.add(e.target);
    }
  }, [d.nodes, d.edges]);
  // `alsoTaken`: ids the same gesture minted before this one (an approval's
  // outcome ends, objectstack#34818 item 4).
  const mintNodeId = React.useCallback(
    (alsoTaken: readonly string[] = []) => freshNodeId(nodes, edges, [...seenNodeIds.current, ...alsoTaken]),
    [nodes, edges],
  );

  const handleAddNode = React.useCallback(() => {
    if (!canEdit) return;
    // A flow's first node is its trigger — seed a `start` node (not a generic
    // `task`) so the canvas opens on the canonical entry point and the author
    // adds subsequent steps from there.
    const newNode: FlowNode = { id: mintNodeId(), type: 'start', label: defaultNodeLabel('start', locale) };
    const next = appendArray(nodes, newNode);
    onPatch!({ nodes: next });
    onSelectionChange?.({ kind: 'node', id: newNode.id, label: flowNodeDisplayName(newNode, locale) });
  }, [canEdit, nodes, onPatch, onSelectionChange, locale, mintNodeId]);

  // Run history needs the published flow name (the engine keys runs by it).
  const flowName = typeof d.name === 'string' && d.name ? d.name : '';
  const labelTranslations = useFlowLabelTranslations(flowName);

  const empty = canEdit ? (
    <div className="p-3">
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded border border-dashed px-3 py-2 text-xs text-muted-foreground hover:bg-muted/30 hover:text-foreground"
        onClick={handleAddNode}
      >
        <Plus className="h-3 w-3" />
        {tr('engine.inspector.add.node', locale)}
      </button>
    </div>
  ) : (
    <PreviewMessage>{tr('engine.flowPreview.emptyHint', locale)}</PreviewMessage>
  );
  if (nodes.length === 0 && !chrome) {
    return <PreviewShell hint={`flow${designMode ? ' · design' : ''}`}>{empty}</PreviewShell>;
  }

  // The canvas, the same element in both chromes (objectui#12454). Under a
  // host's chrome a flow with no node yet keeps its tabs: the canvas section
  // offers the first node, and the other sections read as they do.
  const canvasEl = nodes.length === 0 ? (
    <div className="h-full">{empty}</div>
  ) : (
    // The approval steps' labels in the viewer's language (flow-label-translations.tsx).
    <FlowLabelTranslationsProvider value={labelTranslations}>
    <FlowCanvas
      nodes={nodes}
      edges={edges}
      editable={canEdit}
      designMode={designMode}
      selectedId={selectedId}
      selectedEdgeId={selectedEdgeId}
      locale={locale}
      objectLabels={objectLabels}
      activeNodeId={runHL?.activeNodeId ?? null}
      visitedNodeIds={runHL?.visitedNodeIds}
      traversedEdgeIds={runHL?.traversedEdgeIds}
      invalidNodeIds={invalidNodeIds}
      invalidEdges={invalidEdges}
      onRevealProblem={handleSelectProblem}
      problems={problems}
      revealSignal={reveal}
      onSelect={(n) =>
        n
          ? onSelectionChange?.({ kind: 'node', id: n.id, label: flowNodeDisplayName(n, locale) })
          : onSelectionChange?.(null)
      }
      onSelectEdge={(e, key) =>
        e
          ? onSelectionChange?.({ kind: 'edge', id: key, label: flowEdgeDisplayName(e, nodes, locale) })
          : onSelectionChange?.(null)
      }
      selectedNestedPath={selectedNestedPath}
      onSelectNested={(path, node) =>
        path
          ? onSelectionChange?.({
              kind: NESTED_NODE_KIND,
              id: encodeNestedNodeId(path),
              label: node ? flowNodeDisplayName(node, locale) : path.nodeId,
            })
          : onSelectionChange?.(null)
      }
      onPatch={onPatch}
      mintNodeId={mintNodeId}
      flowName={flowName}
    />
    </FlowLabelTranslationsProvider>
  );

  // The bar's four panel toggles, as the designer has them: one panel at a time beside the canvas.
  const togglePanel = (panel: 'vars' | 'runs' | 'problems' | 'debug') => {
    if (panel === 'vars') {
      setShowVars((v) => !v);
      return;
    }
    setShowRuns((v) => (panel === 'runs' ? !v : false));
    setShowProblems((v) => (panel === 'problems' ? !v : false));
    setShowDebug((v) => (panel === 'debug' ? !v : false));
  };

  if (chrome) {
    // objectui#12454 — the host's item header holds the meta and the tab row,
    // so the preview draws neither, and no frame: the section fills the body.
    const section = chrome.section;
    const debugTarget = chrome.debugTarget ?? null;
    const panelBody = section === 'variables' || section === 'runs' || section === 'problems';
    return (
      <PreviewErrorBoundary fallbackHint={tr('engine.flowPreview.malformed', locale)}>
        <div
          data-testid="flow-preview-section"
          data-section={section}
          className={'grid h-full min-h-0 gap-0 ' + (section === 'debug' && !debugTarget ? 'lg:grid-cols-[1fr_300px]' : 'grid-cols-1')}
        >
          {/* Kept mounted under a body section, so its pan, zoom and opened
              regions are where the author left them when the canvas returns. */}
          <div className={panelBody ? 'hidden' : 'flex min-h-0 min-w-0 flex-col'}>
            <div className="min-h-0 flex-1">{canvasEl}</div>
          </div>
          {section === 'debug' &&
            (debugTarget ? (
              createPortal(
                <div className="flex min-h-0 w-full flex-1 flex-col bg-muted/20" data-testid="flow-debug-in-slot">
                  <FlowSimulatorPanel nodes={nodes} edges={edges} variables={variables} flowType={d.type} locale={locale} onRunStateChange={setRunHL} />
                </div>,
                debugTarget,
              )
            ) : (
              <div className="border-s bg-muted/20">
                <FlowSimulatorPanel nodes={nodes} edges={edges} variables={variables} flowType={d.type} locale={locale} onRunStateChange={setRunHL} />
              </div>
            ))}
          {section === 'variables' && (
            <div className="min-h-0 overflow-auto">
              <div className="mx-auto max-w-3xl space-y-2 px-6 py-5 text-xs">
                <FlowVariablesPanel
                  variables={variables}
                  nodes={nodes}
                  edges={edges}
                  flowText={[d.successMessage, d.errorMessage]}
                  onPatch={canEdit ? onPatch : undefined}
                  locale={locale}
                />
              </div>
            </div>
          )}
          {section === 'runs' && (
            <div className="min-h-0 overflow-hidden">
              <div className="mx-auto h-full max-w-3xl px-3 py-2">
                {/* The engine keys runs by the flow's name; the host offers this section only with one. */}
                {flowName && <FlowRunsPanel flowName={flowName} packageId={packageId} nodes={nodes} locale={locale} published={chrome.published} />}
              </div>
            </div>
          )}
          {section === 'problems' && (
            <div className="min-h-0 overflow-hidden">
              <div className="mx-auto h-full max-w-3xl px-3 py-2">
                <ProblemsPanel
                  problems={problems}
                  nodes={nodes}
                  selectedKey={selectedKey}
                  onSelectProblem={(p) => {
                    handleSelectProblem(p);
                    // The problem's element is selected and revealed on the canvas.
                    if (p.target.kind !== 'flow') chrome.onSectionChange('canvas');
                  }}
                  locale={locale}
                  runStatus={runStatus}
                />
              </div>
            </div>
          )}
        </div>
      </PreviewErrorBoundary>
    );
  }

  return (
    <PreviewShell hint={`flow · ${nodes.length} node${nodes.length === 1 ? '' : 's'}`}>
      <PreviewErrorBoundary fallbackHint={tr('engine.flowPreview.malformed', locale)}>
        <div className={
          'grid gap-0 h-full min-h-[440px] ' +
          (showDebug || showVars || showRuns || showProblems ? 'lg:grid-cols-[1fr_240px]' : 'grid-cols-1')
        }>
          {/* Visual canvas */}
          <div className="flex flex-col min-w-0 min-h-0">
            <div className="rounded-none border-b bg-muted/30 px-3 py-2 text-xs flex flex-wrap items-center gap-x-4 gap-y-1">
              <FlowMetaPills draft={d} runStatus={runStatus} locale={locale} />
              <div className="ms-auto flex items-center gap-1.5">
                {!showDebug && !showRuns && !showProblems && (
                  <button
                    type="button"
                    onClick={() => togglePanel('vars')}
                    className={
                      'inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ' +
                      (showVars
                        ? 'border-violet-500 bg-violet-50 text-violet-700'
                        : 'border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground')
                    }
                    title={tr(showVars ? 'engine.flowPreview.hideVars' : 'engine.flowPreview.showVars', locale)}
                  >
                    <PanelRight className="h-3 w-3" /> {tr('engine.flowPreview.variables', locale)}
                  </button>
                )}
                {flowName && (
                  <button
                    type="button"
                    onClick={() => togglePanel('runs')}
                    className={
                      'inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ' +
                      (showRuns
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground')
                    }
                    title={tr('engine.flowPreview.runsTitle', locale)}
                  >
                    <History className="h-3 w-3" /> {tr('engine.flowPreview.runs', locale)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => togglePanel('problems')}
                  className={
                    'inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ' +
                    (showProblems
                      ? 'border-rose-500 bg-rose-50 text-rose-700'
                      : 'border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground')
                  }
                  title={tr('engine.flowPreview.problemsTitle', locale)}
                >
                  <AlertCircle className="h-3 w-3" /> {tr('engine.flowPreview.problems', locale)}
                  {problems.length > 0 && (
                    <span
                      className={
                        'ms-0.5 inline-flex min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-semibold ' +
                        (errorCount > 0 ? 'bg-destructive/15 text-destructive' : 'bg-amber-500/15 text-amber-600')
                      }
                    >
                      {problems.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => togglePanel('debug')}
                  className={
                    'inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ' +
                    (showDebug
                      ? 'border-sky-500 bg-sky-50 text-sky-700'
                      : 'border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground')
                  }
                >
                  <Bug className="h-3 w-3" /> {tr('engine.flowPreview.debug', locale)}
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0">{canvasEl}</div>
          </div>

          {/* Right side panel: Variables (default), the debug simulator, or
              the engine run history. Collapsible so the canvas can use the
              full width. */}
          {showProblems ? (
            <div className="border-s bg-muted/20">
              <ProblemsPanel
                problems={problems}
                nodes={nodes}
                selectedKey={selectedKey}
                onSelectProblem={handleSelectProblem}
                locale={locale}
                runStatus={runStatus}
              />
            </div>
          ) : showDebug ? (
            <div className="border-s bg-muted/20">
              <FlowSimulatorPanel
                nodes={nodes}
                edges={edges}
                variables={variables}
                flowType={d.type}
                locale={locale}
                onRunStateChange={setRunHL}
              />
            </div>
          ) : showRuns && flowName ? (
            <div className="border-s bg-muted/20">
              <FlowRunsPanel flowName={flowName} packageId={packageId} nodes={nodes} locale={locale} />
            </div>
          ) : showVars ? (
            <div className="border-s bg-muted/20 p-3 text-xs space-y-2">
              <div className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <Variable className="h-3 w-3" /> {tr('engine.flowPreview.variables', locale)}
              </div>
              <FlowVariablesPanel
                variables={variables}
                nodes={nodes}
                edges={edges}
                flowText={[d.successMessage, d.errorMessage]}
                onPatch={canEdit ? onPatch : undefined}
                locale={locale}
              />
            </div>
          ) : null}
        </div>
      </PreviewErrorBoundary>
    </PreviewShell>
  );
}

function Pill({
  icon: Icon,
  label,
  value,
  tone = 'plain',
  title,
  compact = false,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  tone?: FlowRunStatusView['tone'];
  /** Hover text — the run status's reason, for the Status pill; the trigger object's name, for the Trigger pill. */
  title?: string;
  /** The item header's meta (objectui#12454): the value at the caption's weight, plain text muted. */
  compact?: boolean;
}) {
  const cls =
    tone === 'green'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'amber'
        ? 'text-amber-700 dark:text-amber-300'
        : tone === 'muted' || compact
          ? 'text-muted-foreground'
          : 'text-foreground';
  return (
    <span className={compact ? 'whitespace-nowrap' : 'inline-flex items-center gap-1'} title={title}>
      {Icon && <Icon className="h-3 w-3 text-muted-foreground" />}
      <span className="text-muted-foreground">{label}:</span>
      <span className={compact ? `ms-1 [unicode-bidi:isolate] ${cls}` : `font-medium ${cls}`}>{value}</span>
    </span>
  );
}

