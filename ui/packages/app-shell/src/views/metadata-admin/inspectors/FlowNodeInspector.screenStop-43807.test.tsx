// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43807 — a screen's "Stop for the user to confirm" draws what an
 * unset key does on THIS node in THIS flow, and a commit that lands on what
 * unset does clears the key, so unticking and re-ticking never stores an
 * explicit `true` (which parks unattended runs and overrides #15705).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const stubs = vi.hoisted(() => ({ configSchemas: {} as Record<string, unknown> }));

vi.mock('../previews/useFlowNodePalette', () => ({
  useActionConfigSchemas: () => stubs.configSchemas,
  useFlowNodePalette: () => [],
}));
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { FlowNodeInspector } from './FlowNodeInspector';
import { readScreenStop, screenStopCommit, screenStopUnsetDraw } from './screenWaitForInput';
import type { MetadataSelection } from '../preview-registry';
// The inspector and the screen preview reach these by a dynamic import;
// paying their first loads here, at collection, keeps them out of a clocked
// case (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const META_PREFIX = '/api/v1/meta/';

beforeEach(() => {
  stubs.configSchemas = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input);
      const route = url.split('?')[0];
      if (!route.startsWith(META_PREFIX)) return { ok: false, status: 404, headers: new Headers(), json: async () => ({}) };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ type: route.slice(META_PREFIX.length), items: [] }) };
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LABEL = 'Stop for the user to confirm';
const CARD_HELP = 'On by default. When off, a text-only page is skipped and the user never sees it.';

const PERSON_START = { id: 'start', type: 'start', label: 'Start', config: {} };
const RECORD_START = { id: 'start', type: 'start', label: 'Start', config: { triggerType: 'record-after-update', objectName: 'account' } };

function flow(start: Record<string, unknown>, screenConfig: Record<string, unknown>) {
  return { nodes: [start, { id: 'n1', type: 'screen', label: 'Confirm', config: screenConfig }], edges: [] };
}

function renderInspector(draft: Record<string, unknown>) {
  const onPatch = vi.fn();
  render(
    <FlowNodeInspector
      type="flow"
      name="renewal"
      draft={draft}
      selection={{ kind: 'node', id: 'n1' } as MetadataSelection}
      onPatch={onPatch}
      onClearSelection={vi.fn()}
      readOnly={false}
      locale="en-US"
    />,
  );
  return { onPatch, box: screen.getByLabelText(LABEL) as HTMLInputElement };
}

/** The screen's config the last commit wrote. */
const written = (onPatch: { mock: { calls: unknown[][] } }): Record<string, unknown> => {
  const draft = onPatch.mock.calls.at(-1)?.[0] as { nodes: Array<{ id: string; config?: Record<string, unknown> }> };
  return draft.nodes.find((n) => n.id === 'n1')?.config ?? {};
};

describe('readScreenStop: the unset reading follows the runtime rule', () => {
  it.each([
    ['text-only, a person starts the flow', flow(PERSON_START, { title: 'Please confirm' }), 'stops', 'true'],
    ['text-only (body text alone), a person starts it', flow(PERSON_START, { description: 'Save 2 hours?' }), 'stops', 'true'],
    ['text-only, a record change starts it', flow(RECORD_START, { title: 'Please confirm' }), 'unattended', 'false'],
    ['field-less with a blank title', flow(PERSON_START, { title: '   ' }), 'empty', 'false'],
    ['a screen with fields', flow(PERSON_START, { title: 'Hours', fields: [{ name: 'h', type: 'number' }] }), 'own', undefined],
    ['an object form', flow(PERSON_START, { objectName: 'account' }), 'own', undefined],
  ] as const)('%s', (_name, draft, reading, draw) => {
    const r = readScreenStop(draft.nodes[1].config, draft);
    expect(r).toBe(reading);
    expect(screenStopUnsetDraw(r)).toBe(draw);
  });

  it('a schedule or webhook flow by its type alone reads as unattended', () => {
    const draft = { type: 'schedule', nodes: [PERSON_START, { id: 'n1', type: 'screen', config: { title: 'x' } }] };
    expect(readScreenStop(draft.nodes[1].config, draft)).toBe('unattended');
    expect(readScreenStop(draft.nodes[1].config, { ...draft, type: 'api' })).toBe('unattended');
  });

  it('a commit that lands on what unset does clears the key; any other is written', () => {
    expect(screenStopCommit('stops', true)).toBeUndefined();
    expect(screenStopCommit('stops', false)).toBe(false);
    expect(screenStopCommit('unattended', true)).toBe(true);
    expect(screenStopCommit('unattended', false)).toBeUndefined();
    expect(screenStopCommit('empty', true)).toBe(true);
    expect(screenStopCommit('own', true)).toBe(true);
    expect(screenStopCommit('own', false)).toBe(false);
  });
});

describe('the inspector draws what the screen does, and never stores a silent true', () => {
  it('a person-started flow: unset draws ticked; untick writes false; re-tick clears the key', () => {
    const first = renderInspector(flow(PERSON_START, { title: 'Please confirm' }));
    expect(first.box.checked, 'unset stops on a person run').toBe(true);
    expect(screen.getByText(CARD_HELP)).toBeTruthy();
    fireEvent.click(first.box);
    expect(written(first.onPatch).waitForInput).toBe(false);
    cleanup();

    const second = renderInspector(flow(PERSON_START, { title: 'Please confirm', waitForInput: false }));
    expect(second.box.checked).toBe(false);
    fireEvent.click(second.box);
    const config = written(second.onPatch);
    expect('waitForInput' in config, 're-tick returns to unset, not an explicit true').toBe(false);
  });

  it('a record-change flow: unset draws unticked with its own help; a tick writes true, and unticking it clears', () => {
    const first = renderInspector(flow(RECORD_START, { title: 'Please confirm' }));
    expect(first.box.checked, 'unset passes through on a record-change run').toBe(false);
    expect(screen.getByText(/this flow starts without a person/)).toBeTruthy();
    expect(screen.queryByText(CARD_HELP)).toBeNull();
    fireEvent.click(first.box);
    expect(written(first.onPatch).waitForInput).toBe(true);
    cleanup();

    const second = renderInspector(flow(RECORD_START, { title: 'Please confirm', waitForInput: true }));
    expect(second.box.checked).toBe(true);
    fireEvent.click(second.box);
    expect('waitForInput' in written(second.onPatch)).toBe(false);
  });

  it('a field-less screen with no text: unset draws unticked with its own help, and a tick writes true', () => {
    const { onPatch, box } = renderInspector(flow(PERSON_START, {}));
    expect(box.checked).toBe(false);
    expect(screen.getByText(/no fields, title or text/)).toBeTruthy();
    expect(screen.queryByText(CARD_HELP)).toBeNull();
    fireEvent.click(box);
    expect(written(onPatch).waitForInput).toBe(true);
  });

  it('a screen with fields keeps the switch it had: unset unticked, tick writes true (#15705), untick writes false', () => {
    const fields = [{ name: 'hours', type: 'number', label: 'Hours' }];
    const first = renderInspector(flow(PERSON_START, { title: 'Hours', fields }));
    expect(first.box.checked).toBe(false);
    expect(screen.getByText(/A screen with fields, or an object form, stops by itself/)).toBeTruthy();
    fireEvent.click(first.box);
    expect(written(first.onPatch).waitForInput).toBe(true);
    cleanup();

    const second = renderInspector(flow(PERSON_START, { title: 'Hours', fields, waitForInput: true }));
    expect(second.box.checked).toBe(true);
    fireEvent.click(second.box);
    expect(written(second.onPatch).waitForInput).toBe(false);
  });
});
