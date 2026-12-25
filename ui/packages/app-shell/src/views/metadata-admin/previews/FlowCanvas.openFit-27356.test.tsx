// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #27356 row 22 — the flow canvas opens with a diagram wider than itself
 * zoomed out until its width fits, and never zooms a diagram in past 100%.
 *
 * Reported from HotCRM at phone width: a branching flow opened at 100% with its
 * outer branch nodes cut off at both edges.
 *
 * The canvas is the real one. happy-dom lays nothing out, so the viewport's
 * `clientWidth` / `clientHeight` are read from a box this file sets, and
 * `ResizeObserver` is a double whose notifications the tests deliver, the way
 * a browser delivers them: once after `observe`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
// The canvas reaches a dynamic import of this module; pay its load at collection, not in a test's clock.
import '@objectstack/formula/eval-permissions';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { FlowCanvas } from './FlowCanvas';
import type { FlowDesignerEdge, FlowDesignerNode } from './flow-canvas-layout';

// The palette's engine overlay answers "engine absent" (its offline answer).
vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('not found', { status: 404 })),
);

const box = { w: 0, h: 0 };
const observers = new Set<{ cb: ResizeObserverCallback; self: ResizeObserver }>();
class ResizeObserverDouble {
  private entry: { cb: ResizeObserverCallback; self: ResizeObserver };
  constructor(cb: ResizeObserverCallback) {
    this.entry = { cb, self: this as unknown as ResizeObserver };
  }
  observe() {
    observers.add(this.entry);
  }
  unobserve() {
    observers.delete(this.entry);
  }
  disconnect() {
    observers.delete(this.entry);
  }
}
/** Deliver a notification to every live observer, as a browser does after `observe`. */
function notify() {
  act(() => {
    for (const o of [...observers]) o.cb([], o.self);
  });
}

/** The prototype that owns `name` on the viewport element. */
function ownerOf(name: 'clientWidth' | 'clientHeight'): object {
  let p: object | null = HTMLDivElement.prototype;
  while (p && !Object.getOwnPropertyDescriptor(p, name)) p = Object.getPrototypeOf(p);
  if (!p) throw new Error(`no prototype defines ${name}`);
  return p;
}

let realResizeObserver: typeof ResizeObserver | undefined;
beforeEach(() => {
  box.w = 0;
  box.h = 0;
  observers.clear();
  realResizeObserver = globalThis.ResizeObserver;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverDouble;
  const isViewport = (el: Element) => el.getAttribute('role') === 'application';
  vi.spyOn(ownerOf('clientWidth') as HTMLElement, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return isViewport(this) ? box.w : 0;
  });
  vi.spyOn(ownerOf('clientHeight') as HTMLElement, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return isViewport(this) ? box.h : 0;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = realResizeObserver;
  localStorage.clear();
});

const linear = (): { nodes: FlowDesignerNode[]; edges: FlowDesignerEdge[] } => ({
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'assign', type: 'assignment', label: 'Set owner' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'assign' },
    { id: 'e2', source: 'assign', target: 'end' },
  ],
});

/** A decision with three branches: three node columns side by side. */
const branching = (): { nodes: FlowDesignerNode[]; edges: FlowDesignerEdge[] } => ({
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'gate', type: 'decision', label: 'Route lead' },
    { id: 'a', type: 'assignment', label: 'Hot' },
    { id: 'b', type: 'assignment', label: 'Warm' },
    { id: 'c', type: 'assignment', label: 'Cold' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'a', label: 'Hot' },
    { id: 'e3', source: 'gate', target: 'b', label: 'Warm' },
    { id: 'e4', source: 'gate', target: 'c', label: 'Cold' },
    { id: 'e5', source: 'a', target: 'end' },
    { id: 'e6', source: 'b', target: 'end' },
    { id: 'e7', source: 'c', target: 'end' },
  ],
});

function mountAt(w: number, h: number, draft: { nodes: FlowDesignerNode[]; edges: FlowDesignerEdge[] }) {
  box.w = w;
  box.h = h;
  render(
    <FlowCanvas
      nodes={draft.nodes}
      edges={draft.edges}
      editable
      designMode
      selectedId={null}
      onSelect={() => {}}
      onPatch={() => {}}
    />,
  );
  // The browser's first notification after `observe`, at the width just framed.
  notify();
}

/** The pan and zoom the canvas applied to the diagram, and the diagram's own width, read off its layer. */
function view(): { x: number; zoom: number; width: number } {
  const layer = screen.getByRole('application').firstElementChild as HTMLElement;
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(layer.style.transform);
  expect(m, `diagram transform: ${layer.style.transform}`).not.toBeNull();
  return { x: Number(m![1]), zoom: Number(m![3]), width: parseFloat(layer.style.width) };
}

describe('FlowCanvas — a diagram wider than the canvas opens fitted to its width (#27356 row 22)', () => {
  it('a branching flow at phone width opens zoomed out, centred, with every branch inside the canvas', () => {
    mountAt(390, 700, branching());

    const v = view();
    expect(v.width).toBeGreaterThan(390);
    expect(v.zoom).toBeLessThan(1);
    expect(v.x).toBeGreaterThanOrEqual(0);
    expect(v.x + v.width * v.zoom).toBeLessThanOrEqual(390);
    expect(screen.getByText(`${Math.round(v.zoom * 100)}%`)).toBeTruthy();
  });

  it('the same flow on a wide canvas opens at 100%, centred', () => {
    mountAt(1400, 800, branching());

    const v = view();
    expect(v.zoom).toBe(1);
    expect(v.x).toBe((1400 - v.width) / 2);
  });

  it('a flow that already fits a phone-width canvas opens at 100%, not zoomed in', () => {
    mountAt(390, 700, linear());

    const v = view();
    expect(v.width).toBeLessThan(390);
    expect(v.zoom).toBe(1);
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('a hidden canvas (0 wide) opens at 100%, not fitted into nothing', () => {
    mountAt(0, 0, branching());

    expect(view().zoom).toBe(1);
  });
});

/**
 * objectstack#45340 — the label of a branch that leads back stands right of the
 * cards, so the area the canvas fits holds it.
 */
describe('FlowCanvas — the label of a branch that leads back is inside the area that is fitted (objectstack#45340)', () => {
  const loop = (): { nodes: FlowDesignerNode[]; edges: FlowDesignerEdge[] } => ({
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Manager review' },
      { id: 'window', type: 'approval_revise', label: 'Awaiting revision' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'window', label: 'revise' },
      { id: 'e3', source: 'window', target: 'review', label: 'resubmit', type: 'back' },
    ],
  });
  /** The right end of the return branch's label as drawn, in canvas pixels. */
  const labelEnd = () => {
    const v = view();
    const pill = document.querySelectorAll('[data-branch-label]')[1].closest('foreignObject')!;
    const centre = Number(pill.getAttribute('x')) + Number(pill.getAttribute('width')) / 2;
    // "Resubmit" at the pill's 10px face: under 80px with its padding.
    return v.x + (centre + 40) * v.zoom;
  };

  it.each([
    ['a tall narrow canvas', 420, 900],
    ['a phone', 390, 700],
  ])('after Fit to view and on opening, on %s', (_where, w, h) => {
    mountAt(w, h, loop());
    expect(labelEnd()).toBeLessThanOrEqual(w);
    fireEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
    expect(labelEnd()).toBeLessThanOrEqual(w);
  });

  it('control: a flow with no branch that leads back keeps the size of its cards', () => {
    const { nodes, edges } = loop();
    mountAt(1400, 800, { nodes, edges: edges.slice(0, 2) });
    const cards = view().width;
    cleanup();
    mountAt(1400, 800, { nodes, edges });
    expect(view().width).toBeGreaterThan(cards);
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
