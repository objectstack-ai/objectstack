// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi, type Mock } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { FlowCanvas } from './FlowCanvas';
import { extractRegions, NODE_H } from './flow-canvas-layout';
import { predictExpandedNodeHeight } from './flow-region-metrics';
import type { FlowProblem } from './flow-problems';
import { browserClick, browserDrag } from './__tests__/browserClick';
// FlowPreview reaches a dynamic `import('@objectstack/lint')`; pay its load at collection, not in a test's clock.
import '@objectstack/lint';
import { createI18n, I18nProvider, transformSpecTranslations } from '@object-ui/i18n';
import type { TranslationData } from '@objectstack/spec/system';
import { FlowPreview, FlowSelectionTitle, flowSelectionHeading } from './FlowPreview';
import {
  FlowLabelTranslationsProvider,
  flowLabelTranslations,
  useFlowLabelTranslations,
  type FlowLabelTranslations,
} from './flow-label-translations';
import { activeFlowsBundle } from '@object-ui/i18n';

afterEach(cleanup);

/**
 * objectui#4699 — every `<FlowCanvas>` mount pulls in `useFlowNodePalette` →
 * `useActionDescriptors`, which fires a real `GET ${apiBase()}/automation/
 * actions` on mount and aborts it (AbortController) on unmount — the engine's
 * server-published node-palette overlay, source-controlled offline fallback
 * `NODE_PALETTE`. This vitest `dom` project's happy-dom environment answers
 * `fetch` with its OWN polyfill (backed by Node's `http`/`https` core client,
 * not undici — see `happy-dom/lib/fetch/Fetch.js`'s `import HTTP from
 * 'http'`), so with nothing listening the abort races a REAL socket and Node
 * prints an unhandled `Error: socket hang up` / `ECONNRESET` per mount (19
 * lines isolating this file — a different transport than the plain-fetch
 * `ECONNREFUSED` family in #4688/#4697, which goes through undici's global
 * fetch instead). None of the assertions below exercise the server overlay,
 * so answer the endpoint with "engine absent" (404) — the exact degrade the
 * hook already falls back from — instead of letting a real connection open.
 */
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      expect(String(url)).toBe('/api/v1/automation/actions');
      return new Response('not found', { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * ADR-0044: an un-declared cycle is surfaced INLINE on the canvas — the
 * offending edges/nodes are painted red (data-invalid) and an error banner
 * shows the message. Each banner row with a concrete target is clickable and
 * reveals (selects + pans to) the offending element — the same reveal the
 * Problems panel does — so the always-visible banner is actionable.
 */
describe('FlowCanvas — inline cycle/error surfacing', () => {
  const nodes = [
    { id: 'a', type: 'approval' },
    { id: 'w', type: 'wait' },
  ];
  const edges = [
    { source: 'a', target: 'w', label: 'revise' },
    { source: 'w', target: 'a', label: 'resubmit' }, // unmarked cycle
  ];
  const cycleProblem: FlowProblem = {
    id: 'cyc1',
    level: 'error',
    message: 'Cycle detected (a → w → a). Mark the closing edge as a back-edge.',
    target: { kind: 'edge', edgeKey: 'w->a#1', source: 'w', target: 'a' },
    source: 'structural',
  };

  it('renders the error banner (from problems) and marks invalid edges + nodes', () => {
    const { container } = render(
      <FlowCanvas
        nodes={nodes}
        edges={edges}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
        invalidNodeIds={['a', 'w']}
        invalidEdges={new Set(['a->w', 'w->a'])}
        problems={[cycleProblem]}
      />,
    );
    expect(screen.getByText(/Cycle detected/)).toBeInTheDocument();
    // Two cycle edges + two cycle nodes carry the data-invalid marker.
    expect(container.querySelectorAll('[data-invalid="true"]').length).toBeGreaterThanOrEqual(4);
  });

  it('reveals the offending element when a banner row is clicked', () => {
    const onRevealProblem = vi.fn();
    render(
      <FlowCanvas
        nodes={nodes}
        edges={edges}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
        problems={[cycleProblem]}
        onRevealProblem={onRevealProblem}
      />,
    );
    fireEvent.click(screen.getByText(/Cycle detected/));
    expect(onRevealProblem).toHaveBeenCalledWith(cycleProblem);
  });

  it('only counts error-level problems in the banner (warnings are not shown)', () => {
    render(
      <FlowCanvas
        nodes={nodes}
        edges={edges}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
        problems={[{ id: 'w1', level: 'warning', message: 'Just a heads-up', target: { kind: 'flow' }, source: 'structural' }]}
      />,
    );
    expect(screen.queryByText(/Just a heads-up/)).toBeNull();
  });

  it('shows no banner and no invalid markers for a clean flow', () => {
    const { container } = render(
      <FlowCanvas
        nodes={nodes}
        edges={[{ source: 'a', target: 'w', label: 'revise' }]}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    expect(screen.queryByText(/Cycle detected/)).toBeNull();
    expect(container.querySelectorAll('[data-invalid="true"]').length).toBe(0);
  });
});

describe('FlowCanvas — inline nested container regions (#2670 Phase 2)', () => {
  const LOOP_NODES = [
    { id: 'start', type: 'start' },
    {
      id: 'each',
      type: 'loop',
      label: 'For each order',
      config: { body: { nodes: [{ id: 'charge', type: 'http', label: 'Charge card' }], edges: [] } },
    },
    { id: 'after', type: 'end', label: 'After' },
  ];
  const LOOP_EDGES = [
    { source: 'start', target: 'each' },
    { source: 'each', target: 'after' },
  ];

  it('expands a loop body INLINE inside the container card, and collapses back', () => {
    const { container } = render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    // Collapsed by default: no body step, an expand control with aria-expanded=false.
    expect(screen.queryByText('Charge card')).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Expand nested regions' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    // Expanded: the body node renders INLINE inside the container card (not portaled).
    const card = container.querySelector('[data-node-id="each"]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Charge card');
    const collapse = screen.getByRole('button', { name: 'Collapse nested regions' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(collapse);
    expect(screen.queryByText('Charge card')).not.toBeInTheDocument();
  });

  it('pushes the layer below down by exactly the predicted height delta', () => {
    const { container } = render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    const topOfAfter = () =>
      parseFloat((container.querySelector('[data-node-id="after"]') as HTMLElement).style.top);
    const before = topOfAfter();
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    const predicted = predictExpandedNodeHeight(extractRegions(LOOP_NODES[1] as never));
    // The card renders at the predicted height, and the node below moved down
    // by exactly (predicted − NODE_H) — DOM and layout share one number.
    const card = container.querySelector('[data-node-id="each"]') as HTMLElement;
    expect(parseFloat(card.style.height)).toBeCloseTo(predicted, 3);
    expect(topOfAfter() - before).toBeCloseTo(predicted - NODE_H, 3);
  });

  it('labels parallel branches when expanded inline', () => {
    render(
      <FlowCanvas
        nodes={[
          {
            id: 'p',
            type: 'parallel',
            label: 'Fan out',
            config: {
              branches: [
                { name: 'Slack', nodes: [{ id: 'a', type: 'http', label: 'Notify Slack' }], edges: [] },
                { nodes: [{ id: 'b', type: 'http', label: 'Notify CRM' }], edges: [] },
              ],
            },
          },
        ]}
        edges={[]}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    expect(screen.getByText('Slack')).toBeInTheDocument(); // named branch
    expect(screen.getByText('Branch 2')).toBeInTheDocument(); // unnamed → indexed
    expect(screen.getByText('Notify CRM')).toBeInTheDocument();
  });

  it('does not add a region control to a legacy flat loop (no config.body)', () => {
    render(
      <FlowCanvas
        nodes={[{ id: 'l', type: 'loop', label: 'Legacy loop', config: { collection: '{items}' } }]}
        edges={[]}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /nested regions/i })).not.toBeInTheDocument();
  });
});

describe('FlowCanvas — nested-node selection on the inline canvas (#2670 Phase 3)', () => {
  const LOOP_NODES = [
    { id: 'start', type: 'start' },
    {
      id: 'each',
      type: 'loop',
      label: 'For each order',
      config: { body: { nodes: [{ id: 'charge', type: 'http', label: 'Charge card' }], edges: [] } },
    },
    { id: 'after', type: 'end', label: 'After' },
  ];
  const LOOP_EDGES = [
    { source: 'start', target: 'each' },
    { source: 'each', target: 'after' },
  ];

  it('emits a structured nested path (not the container) when a body node is clicked', () => {
    const onSelect = vi.fn();
    const onSelectNested = vi.fn();
    render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable
        designMode
        selectedId={null}
        onSelect={onSelect}
        onSelectNested={onSelectNested}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    onSelect.mockClear(); // the expand toggle itself must not have selected anything
    fireEvent.click(screen.getByText('Charge card'));
    // The nested node routes to onSelectNested with its full path + node…
    expect(onSelectNested).toHaveBeenCalledTimes(1);
    const [path, node] = onSelectNested.mock.calls[0];
    expect(path).toEqual({ containerId: 'each', regionKey: 'body', nodeId: 'charge' });
    expect(node.id).toBe('charge');
    // …and the click never bubbles up to select the container node.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('paints the selection ring (aria-pressed) on the matching nested node', () => {
    const { container } = render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable
        designMode
        selectedId={null}
        onSelect={() => {}}
        onSelectNested={() => {}}
        selectedNestedPath={{ containerId: 'each', regionKey: 'body', nodeId: 'charge' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    const nested = container.querySelector('[data-region-node-id="charge"]') as HTMLElement;
    expect(nested).not.toBeNull();
    expect(nested.getAttribute('aria-pressed')).toBe('true');
  });

  it('clears the nested selection when its container is collapsed', () => {
    const onSelectNested = vi.fn();
    render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable
        designMode
        selectedId={null}
        onSelect={() => {}}
        onSelectNested={onSelectNested}
        selectedNestedPath={{ containerId: 'each', regionKey: 'body', nodeId: 'charge' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse nested regions' }));
    expect(onSelectNested).toHaveBeenCalledWith(null);
  });

  it('tags a parallel branch node with its indexed region key', () => {
    const onSelectNested = vi.fn();
    render(
      <FlowCanvas
        nodes={[
          {
            id: 'fan',
            type: 'parallel',
            label: 'Fan out',
            config: {
              branches: [
                { name: 'Slack', nodes: [{ id: 'a', type: 'http', label: 'Notify Slack' }], edges: [] },
                { nodes: [{ id: 'b', type: 'http', label: 'Notify CRM' }], edges: [] },
              ],
            },
          },
        ]}
        edges={[]}
        editable
        designMode
        selectedId={null}
        onSelect={() => {}}
        onSelectNested={onSelectNested}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    fireEvent.click(screen.getByText('Notify CRM'));
    expect(onSelectNested).toHaveBeenCalledTimes(1);
    const [path] = onSelectNested.mock.calls[0];
    expect(path).toEqual({ containerId: 'fan', regionKey: 'branch-1', nodeId: 'b' });
  });

  it('keeps the tray read-only (no nested selection) outside design mode', () => {
    const onSelectNested = vi.fn();
    const { container } = render(
      <FlowCanvas
        nodes={LOOP_NODES}
        edges={LOOP_EDGES}
        editable={false}
        designMode={false}
        selectedId={null}
        onSelect={() => {}}
        onSelectNested={onSelectNested}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    const nested = container.querySelector('[data-region-node-id="charge"]') as HTMLElement;
    // The hook is always present, but read-only → not a button, no click routing.
    expect(nested).not.toBeNull();
    expect(nested.getAttribute('role')).toBeNull();
    fireEvent.click(screen.getByText('Charge card'));
    expect(onSelectNested).not.toHaveBeenCalled();
  });
});

/**
 * objectui#3172 — node geometry is the spec's `FlowNode.position`.
 *
 * `FlowNodeSchema` is `.strict()` (objectstack#4001), so the designer's retired
 * `ui: { x, y }` spelling is not a cosmetic divergence: a draft carrying it is
 * flagged by the live client validation and rejected on save with a 422. These
 * tests therefore assert BOTH halves of the fix — every write path emits
 * `position`, and no patch may carry `ui` anywhere, including the legacy nodes a
 * patch merely passes through (migrate-on-write).
 *
 * The compiler cannot help here: `FlowDesignerNode` has an index signature, so
 * `ui: {…}` type-checks. These assertions are the guard.
 */
describe('FlowCanvas — geometry writes are spec-canonical `position` (#3172)', () => {
  /** A stored flow from before the convergence: node `b` is pinned via `ui`. */
  const LEGACY_NODES = [
    { id: 'a', type: 'start', label: 'Start' },
    { id: 'b', type: 'script', label: 'Do the thing', ui: { x: 400, y: 120 } },
  ];
  const LEGACY_EDGES = [{ source: 'a', target: 'b' }];

  const patchedNodes = (onPatch: ReturnType<typeof vi.fn>): Array<Record<string, unknown>> => {
    expect(onPatch).toHaveBeenCalledTimes(1);
    const patch = onPatch.mock.calls[0][0] as { nodes?: Array<Record<string, unknown>> };
    expect(Array.isArray(patch.nodes)).toBe(true);
    return patch.nodes!;
  };

  /** No node in the patch may carry the retired key — the strict-schema gate. */
  const expectNoLegacyKey = (nodes: Array<Record<string, unknown>>) => {
    for (const n of nodes) expect(Object.keys(n)).not.toContain('ui');
  };

  const dragCard = (container: HTMLElement, id: string, dx: number, dy: number) => {
    const card = container.querySelector(`[data-node-id="${id}"] [role="button"]`) as HTMLElement;
    expect(card).not.toBeNull();
    fireEvent.pointerDown(card, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(card, { clientX: dx, clientY: dy });
    fireEvent.pointerUp(card, { clientX: dx, clientY: dy });
  };

  // `Mock<…>` with the prop's own signature, not `ReturnType<typeof vi.fn>` —
  // the latter is the un-instantiated `Mock<Procedure | Constructable>`, which
  // `onPatch` does not accept (objectui#4040).
  const renderCanvas = (
    onPatch: Mock<NonNullable<React.ComponentProps<typeof FlowCanvas>['onPatch']>>,
    { nodes = LEGACY_NODES, selectedId = null }: { nodes?: typeof LEGACY_NODES; selectedId?: string | null } = {},
  ) =>
    render(
      <FlowCanvas
        nodes={nodes}
        edges={LEGACY_EDGES}
        editable
        designMode
        selectedId={selectedId}
        onSelect={() => {}}
        onPatch={onPatch}
      />,
    );

  it('renders a legacy `ui`-pinned node at its stored point (compat read)', () => {
    const { container } = renderCanvas(vi.fn());
    const card = container.querySelector('[data-node-id="b"]') as HTMLElement;
    expect(card.style.left).toBe('400px');
    expect(card.style.top).toBe('120px');
  });

  it('drag → the dragged node gets `position`, and no node keeps `ui`', () => {
    const onPatch = vi.fn();
    const { container } = renderCanvas(onPatch);
    dragCard(container, 'b', 30, 20);
    const nodes = patchedNodes(onPatch);
    const dragged = nodes.find((n) => n.id === 'b')!;
    // Dropped 30/20 px from its stored (400, 120) pin — committed as `position`.
    expect(dragged.position).toEqual({ x: 430, y: 140 });
    expectNoLegacyKey(nodes);
  });

  it('drag of ANOTHER node still heals the legacy one (migrate-on-write)', () => {
    const onPatch = vi.fn();
    const { container } = renderCanvas(onPatch);
    dragCard(container, 'a', 25, 25);
    const nodes = patchedNodes(onPatch);
    // The untouched legacy node is lifted onto `position` at the same point…
    expect(nodes.find((n) => n.id === 'b')!.position).toEqual({ x: 400, y: 120 });
    // …and the dragged node carries a fresh finite position.
    const moved = nodes.find((n) => n.id === 'a')!.position as { x: number; y: number };
    expect(Number.isFinite(moved.x) && Number.isFinite(moved.y)).toBe(true);
    expectNoLegacyKey(nodes);
  });

  /** The open add-node palette's row for `label` (objectui#11778: every "+" opens it). */
  const pickInPalette = (label: string) => {
    const option = screen.getAllByRole('option').find((o) => o.textContent?.startsWith(label));
    expect(option, `palette row ${label}`).toBeDefined();
    fireEvent.click(option!);
  };

  it('insert-on-edge → the new node is auto-laid (objectui#11778), legacy node still healed', () => {
    const onPatch = vi.fn();
    renderCanvas(onPatch);
    fireEvent.click(screen.getByRole('button', { name: 'Insert node here' }));
    pickInPalette('Create record');
    const nodes = patchedNodes(onPatch);
    expect(nodes).toHaveLength(3);
    // Unpinned, like an append: the layered layout gives it its own layer.
    expect(nodes[2].position).toBeUndefined();
    expect(nodes.find((n) => n.id === 'b')!.position).toEqual({ x: 400, y: 120 });
    expectNoLegacyKey(nodes);
  });

  it('append (+ handle) → new node is auto-laid, legacy node still healed', () => {
    const onPatch = vi.fn();
    renderCanvas(onPatch);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add connected node' })[0]);
    pickInPalette('Create record');
    const nodes = patchedNodes(onPatch);
    expect(nodes).toHaveLength(3);
    // An appended node is deliberately unpinned (the layered layout slots it).
    expect(nodes[2].position).toBeUndefined();
    expect(nodes.find((n) => n.id === 'b')!.position).toEqual({ x: 400, y: 120 });
    expectNoLegacyKey(nodes);
  });

  it('a patch that is not about geometry at all is still `ui`-free (delete)', () => {
    const onPatch = vi.fn();
    renderCanvas(onPatch, { selectedId: 'a' });
    fireEvent.keyDown(screen.getByRole('application', { name: 'Flow canvas' }), { key: 'Delete' });
    const nodes = patchedNodes(onPatch);
    expect(nodes.map((n) => n.id)).toEqual(['b']);
    expectNoLegacyKey(nodes);
  });
});

/**
 * objectui#11546 — on a read-only design canvas a node click selects the node;
 * only the drag is withheld. Measured in Chromium before the fix: the node's
 * pointer-down returned before stopping propagation, the background cleared
 * the selection and captured the pointer, and the click landed on the
 * viewport. The presses below are routed the way a browser routes them
 * (`browserClick` / `browserDrag`), since happy-dom routes nothing by capture.
 */
describe('FlowCanvas — a node press on a read-only design canvas selects, and only the drag is withheld (objectui#11546)', () => {
  const NODES = [
    { id: 'a', type: 'start', label: 'Start' },
    { id: 'b', type: 'script', label: 'Do the thing' },
  ];
  const EDGES = [{ source: 'a', target: 'b' }];

  const renderCanvas = ({
    editable,
    designMode,
    onSelect = vi.fn(),
    onPatch = vi.fn(),
  }: {
    editable: boolean;
    designMode: boolean;
    onSelect?: Mock<React.ComponentProps<typeof FlowCanvas>['onSelect']>;
    onPatch?: Mock<NonNullable<React.ComponentProps<typeof FlowCanvas>['onPatch']>>;
  }) => {
    const utils = render(
      <FlowCanvas
        nodes={NODES}
        edges={EDGES}
        editable={editable}
        designMode={designMode}
        selectedId={null}
        onSelect={onSelect}
        onPatch={onPatch}
      />,
    );
    const card = (id: string) => {
      const el = utils.container.querySelector(`[data-node-id="${id}"] [role="button"]`) as HTMLElement | null;
      expect(el, `the canvas must render node ${id}`).not.toBeNull();
      return el!;
    };
    const at = (id: string) => {
      const el = utils.container.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
      return `${el.style.left},${el.style.top}`;
    };
    const viewport = screen.getByRole('application', { name: 'Flow canvas' });
    const panTransform = () => (viewport.firstElementChild as HTMLElement).style.transform;
    return { onSelect, onPatch, card, at, viewport, panTransform };
  };

  it('read-only: a click on a node selects that node and never clears the selection', () => {
    const { onSelect, card } = renderCanvas({ editable: false, designMode: true });
    browserClick(card('b'));
    expect(onSelect.mock.calls.map(([n]) => n?.id ?? null)).toEqual(['b']);
  });

  it('read-only: a drag on a node moves nothing, writes nothing and pans nothing', () => {
    const { onPatch, card, at, panTransform } = renderCanvas({ editable: false, designMode: true });
    const before = { node: at('b'), pan: panTransform() };
    const captor = browserDrag(card('b'), 60, 60);
    expect(captor).toBeNull();
    expect(onPatch).not.toHaveBeenCalled();
    expect({ node: at('b'), pan: panTransform() }).toEqual(before);
  });

  it('editable designer (the control): a click selects, and a drag still moves the node', () => {
    const { onSelect, onPatch, card } = renderCanvas({ editable: true, designMode: true });
    browserClick(card('b'));
    expect(onSelect.mock.calls.map(([n]) => n?.id ?? null)).toEqual(['b']);

    expect(browserDrag(card('b'), 60, 60)).toBe(card('b'));
    expect(onPatch).toHaveBeenCalledTimes(1);
    const moved = (onPatch.mock.calls[0][0] as { nodes: Array<{ id: string; position?: unknown }> }).nodes.find((n) => n.id === 'b');
    expect(moved?.position).toBeDefined();
  });

  it('outside design mode a press on a node, which selects nothing, still pans the canvas', () => {
    const { onPatch, card, viewport, panTransform } = renderCanvas({ editable: false, designMode: false });
    const before = panTransform();
    expect(browserDrag(card('b'), 60, 60)).toBe(viewport);
    expect(panTransform()).not.toBe(before);
    expect(onPatch).not.toHaveBeenCalled();
  });
});


/**
 * The flow designer reads a package's `flows` translations: the flow's label
 * (`flows.<flow>.label`) and each step's label by the one key the spec gives
 * it — `approvals.<node_id>.label` for an approval, `screens.<node_id>.title`
 * for an untitled screen, `nodes.<node_id>.label` for any other node (ruling
 * 7076440876), nested nodes included — in the viewer's language, from the
 * bundle `FlowRunner` reads. An edge has no key, so it stays authored; with no
 * translation everything is authored, as before.
 */
describe('Flow designer — package label translations (flows.<flow>.label, approvals / screens / nodes)', () => {
  const ZH_CN: TranslationData = {
    flows: {
      opportunity_approval: {
        label: '大额商机审批',
        approvals: { manager_review: { label: '经理审核' }, director_signoff: { label: '总监签批' } },
        nodes: { big: { label: '超过一百万？' }, tell_signer: { label: '通知签署人' }, review_deal: { label: '审阅交易步骤' } },
        screens: { confirm: { title: '确认' }, review_deal: { title: '审阅交易' }, greet: { title: '你好 {{vars.name}}' } },
      },
    },
  };
  const NODES = [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'manager_review', type: 'approval', label: 'Manager review' },
    { id: 'big', type: 'decision', label: 'Over 1M?' },
    {
      id: 'each',
      type: 'loop',
      label: 'For each signer',
      config: {
        body: {
          nodes: [
            { id: 'director_signoff', type: 'approval', label: 'Director sign-off' },
            { id: 'tell_signer', type: 'notify', label: 'Tell signer' },
          ],
          edges: [{ source: 'director_signoff', target: 'tell_signer' }],
        },
      },
    },
  ];
  const EDGES = [
    { source: 'start', target: 'manager_review' },
    { source: 'manager_review', target: 'big', label: 'approve' },
    { source: 'big', target: 'each', label: 'Yes, over 1M' },
  ];
  const DRAFT = { name: 'opportunity_approval', label: 'Large Deal Approval', nodes: NODES, edges: EDGES };

  function zhInstance() {
    const instance = createI18n({ defaultLanguage: 'zh-CN', detectBrowserLanguage: false });
    instance.addResourceBundle('zh-CN', 'translation', transformSpecTranslations(ZH_CN as Record<string, unknown>), true, true);
    return instance;
  }
  const zh = (): FlowLabelTranslations => {
    const t = flowLabelTranslations(activeFlowsBundle(zhInstance(), 'zh-CN', 'opportunity_approval'), 'opportunity_approval', 'zh-CN');
    expect(t).toBeDefined();
    return t!;
  };

  it('resolves the flow label and each step label by its node type out of the loaded resource tree', () => {
    const t = zh();
    expect(t.flowLabel).toBe('大额商机审批');
    expect(t.stepLabel({ id: 'manager_review', type: 'approval' })).toBe('经理审核');
    expect(t.stepLabel({ id: 'director_signoff', type: 'approval' })).toBe('总监签批');
    // Any other node by `nodes.<node_id>.label`, nested ones included.
    expect(t.stepLabel({ id: 'big', type: 'decision' })).toBe('超过一百万？');
    expect(t.stepLabel({ id: 'tell_signer', type: 'notify' })).toBe('通知签署人');
    // An untitled screen by `screens.<node_id>.title`, the key its run-time title already uses.
    expect(t.stepLabel({ id: 'confirm', type: 'screen' })).toBe('确认');
    // A titled screen's label by `nodes.<node_id>.label`; its `screens` title overlays the heading, read apart.
    expect(t.stepLabel({ id: 'review_deal', type: 'screen', config: { title: 'Review the deal' } })).toBe('审阅交易步骤');
    expect(t.screenTitle({ id: 'review_deal', type: 'screen' })).toBe('审阅交易');
    // One string, one key: a type reads its own group only, whatever the id.
    expect(t.stepLabel({ id: 'manager_review', type: 'decision' })).toBeUndefined();
    expect(t.stepLabel({ id: 'big', type: 'approval' })).toBeUndefined();
    expect(t.stepLabel({ id: 'big', type: 'screen' })).toBeUndefined();
    expect(t.stepLabel({ id: 'unknown_step', type: 'approval' })).toBeUndefined();
    expect(t.stepLabel({ type: 'decision' })).toBeUndefined();
    // No bundle for the flow: nothing to translate with.
    expect(flowLabelTranslations(activeFlowsBundle(zhInstance(), 'zh-CN', 'other_flow'), 'other_flow', 'zh-CN')).toBeUndefined();
  });

  it('useFlowLabelTranslations reads the console provider’s active language', () => {
    let seen: FlowLabelTranslations | undefined;
    function Probe() {
      seen = useFlowLabelTranslations('opportunity_approval');
      return null;
    }
    render(
      <I18nProvider instance={zhInstance()} persistLanguage={false}>
        <Probe />
      </I18nProvider>,
    );
    expect(seen?.flowLabel).toBe('大额商机审批');
    expect(seen?.stepLabel({ id: 'manager_review', type: 'approval' })).toBe('经理审核');
  });

  it('draws every translated step label on the canvas, nested ones included; branch-edge labels stay authored', () => {
    const { container } = render(
      <FlowLabelTranslationsProvider value={zh()}>
        <FlowCanvas nodes={NODES} edges={EDGES} editable={false} designMode={false} selectedId={null} onSelect={() => {}} />
      </FlowLabelTranslationsProvider>,
    );
    const card = (id: string) => container.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
    expect(card('manager_review').textContent).toContain('经理审核');
    expect(card('manager_review').textContent).not.toContain('Manager review');
    expect(card('big').textContent).toContain('超过一百万？');
    expect(card('big').textContent).not.toContain('Over 1M?');
    // A node with no translation keeps its authored label.
    expect(card('start').textContent).toContain('Start');
    // A decision branch's authored edge label has no package key, so it stays as written. (An approval's
    // `approve` / `reject` outcome pills are the designer's own vocabulary, not the package bundle's.)
    expect(screen.getByText('Yes, over 1M')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand nested regions' }));
    expect(card('each').textContent).toContain('总监签批');
    expect(card('each').textContent).not.toContain('Director sign-off');
    expect(card('each').textContent).toContain('通知签署人');
    expect(card('each').textContent).not.toContain('Tell signer');
  });

  it('draws a titled screen by its nodes key; an untitled screen whose translated title adds a hole keeps its authored label', () => {
    const screens = [
      { id: 'review_deal', type: 'screen', label: 'Review deal step', config: { title: 'Review the deal' } },
      { id: 'greet', type: 'screen', label: 'Greeting' },
    ];
    const t = zh();
    expect(t.stepLabel({ id: 'greet', type: 'screen' })).toBeUndefined();
    const { container } = render(
      <FlowLabelTranslationsProvider value={t}>
        <FlowCanvas nodes={screens} edges={[{ source: 'review_deal', target: 'greet' }]} editable={false} designMode={false} selectedId={null} onSelect={() => {}} />
      </FlowLabelTranslationsProvider>,
    );
    const card = (id: string) => container.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
    expect(card('review_deal').textContent).toContain('审阅交易步骤');
    expect(card('review_deal').textContent).not.toContain('Review deal step');
    expect(card('greet').textContent).toContain('Greeting');
    expect(card('greet').textContent).not.toContain('{{');
  });

  it('with no translation the canvas draws the authored labels, as before', () => {
    const { container } = render(
      <FlowCanvas nodes={NODES} edges={EDGES} editable={false} designMode={false} selectedId={null} onSelect={() => {}} />,
    );
    expect((container.querySelector('[data-node-id="manager_review"]') as HTMLElement).textContent).toContain('Manager review');
  });

  it('FlowPreview hands the bundle in from the console provider', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
    const { container } = render(
      <I18nProvider instance={zhInstance()} persistLanguage={false}>
        <FlowPreview type="flow" name="opportunity_approval" draft={DRAFT} selection={null} onSelectionChange={() => {}} />
      </I18nProvider>,
    );
    expect((container.querySelector('[data-node-id="manager_review"]') as HTMLElement).textContent).toContain('经理审核');
  });

  it('the inspector header titles an approval step by its translation and shows the authored label beside it', () => {
    const t = zh();
    const top = flowSelectionHeading(DRAFT, { kind: 'node', id: 'manager_review' }, undefined, t);
    expect(top).toMatchObject({ title: '经理审核', source: 'Manager review' });
    render(<FlowSelectionTitle heading={top} />);
    expect(screen.getByText('经理审核')).toBeInTheDocument();
    expect(screen.getByTestId('flow-selection-source').textContent).toContain('Manager review');
    // A decision step by its `nodes` key, the same way.
    expect(flowSelectionHeading(DRAFT, { kind: 'node', id: 'big' }, undefined, t)).toMatchObject({ title: '超过一百万？', source: 'Over 1M?' });
    // A step the bundle does not translate: authored title, no source line.
    const start = flowSelectionHeading(DRAFT, { kind: 'node', id: 'start' }, undefined, t);
    expect(start.title).toBe('Start');
    expect(start).not.toHaveProperty('source');
    // No translations: exactly as before.
    expect(flowSelectionHeading(DRAFT, { kind: 'node', id: 'manager_review' })).not.toHaveProperty('source');
    expect(flowSelectionHeading(DRAFT, { kind: 'node', id: 'manager_review' }).title).toBe('Manager review');
  });
});

/**
 * objectstack#44843 — pan, fit and drag measure from the left, so the canvas is
 * laid out from the left in a right-to-left page too; what is written on it
 * reads the way the page does. Only the attributes can be pinned here: the
 * positions they give are the browser's.
 */
describe('FlowCanvas — a page that reads from right to left (objectstack#44843)', () => {
  const NODES = [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'big', type: 'decision', label: 'Over 1M?' },
  ];
  const canvasIn = (language: string) => {
    render(
      <I18nProvider instance={createI18n({ defaultLanguage: language, detectBrowserLanguage: false })} persistLanguage={false}>
        <FlowCanvas nodes={NODES} edges={[{ source: 'start', target: 'big', label: 'Next' }]} editable designMode selectedId={null} onSelect={() => {}} />
      </I18nProvider>,
    );
    return screen.getByRole('application');
  };

  it('keeps the canvas origin at the left and gives the cards and edge labels the page’s direction', () => {
    const viewport = canvasIn('ar');
    expect(viewport.getAttribute('dir')).toBe('ltr');
    expect(viewport.querySelector('[data-node-id="big"]')?.closest('[dir]')?.getAttribute('dir')).toBe('rtl');
    expect(viewport.querySelector('[data-branch-label]')?.closest('[dir]')?.getAttribute('dir')).toBe('rtl');
  });

  it('reads from left to right in English', () => {
    const viewport = canvasIn('en');
    expect(viewport.getAttribute('dir')).toBe('ltr');
    expect(viewport.querySelector('[data-node-id="big"]')?.closest('[dir]')?.getAttribute('dir')).toBe('ltr');
  });
});
