// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#26858 — on the Studio Automations page, the flow edge condition
 * shows what the pending draft's publish will refuse at that condition.
 *
 * The page reads the flow's draft itself (it is not the metadata edit page),
 * so the verdict the draft read serves since objectstack#26707 never reached
 * an inspector. The page now keeps that verdict, provides it to the inspector
 * (`DraftVerdictContext`), and reads it again after each draft save.
 *
 * The inspector is the real registered `FlowInspector`, which opens
 * `FlowEdgeInspector` for an edge; the canvas is a stand-in that selects an
 * edge and edits the flow on demand. The client is a server double whose draft
 * read judges a stored draft the way `expression-invalid` does: it refuses an
 * edge condition that does not parse, at `edges.N.condition`.
 *
 * objectstack#43487 — and when a Save's publish refuses the start condition or
 * an edge condition: its draft is taken back, so the refusal itself is kept,
 * shown there, and holds the next Save.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const PKG = 'com.acme.app';
const BROKEN = 'record.name ==';
const REFUSAL = 'Unexpected token: EOF — source: `record.name ==`';

const FLOW = {
  name: 'edge_cel',
  label: 'Edge CEL',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'decide', type: 'decision', label: 'Decide' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'decide' },
    { id: 'e2', source: 'decide', target: 'end', type: 'conditional', condition: BROKEN },
  ],
};

const server = vi.hoisted(() => ({
  draft: null as Record<string, unknown> | null,
  draftReads: 0,
  /** The live flow, for a flow with no pending draft. */
  live: null as Record<string, unknown> | null,
  /** What a publish of a body refuses. */
  refuse: (_body: Record<string, unknown>): Array<{ path: string; message: string }> => [],
  /** Every write, in order. */
  log: [] as string[],
}));

/** The publish verdict on a stored draft: an edge condition that does not parse is refused at its path. */
function verdictOf(body: Record<string, unknown>) {
  const edges = (body.edges ?? []) as Array<{ condition?: string }>;
  const errors = edges.flatMap((e, i) =>
    e.condition === BROKEN ? [{ path: `edges.${i}.condition`, message: REFUSAL, code: 'expression-invalid' }] : [],
  );
  return errors.length ? { valid: false, errors } : { valid: true };
}

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async () => [{ name: 'edge_cel', label: 'Edge CEL' }]),
  listDrafts: vi.fn(async () => []),
  listTypes: vi.fn(async () => ({ entries: [] })),
  get: vi.fn(async () => null),
  references: vi.fn(async () => []),
  withPreviewDrafts: vi.fn((): unknown => mockClient),
  layered: vi.fn(async () => ({ code: null, overlay: null, overlayScope: null, effective: server.live, editable: true })),
  getDraft: vi.fn(async (type: string, name: string) => {
    server.draftReads += 1;
    if (!server.draft) {
      throw Object.assign(new Error(`No pending draft exists for ${type}/${name}.`), { code: 'NO_DRAFT', status: 404 });
    }
    return { type, name, item: { ...server.draft, _draft: true, _diagnostics: verdictOf(server.draft) } };
  }),
  save: vi.fn(async (type: string, name: string, item: unknown) => {
    server.log.push('save');
    server.draft = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
    return { type, name, item };
  }),
  publish: vi.fn(async () => {
    server.log.push('publish');
    const issues = server.refuse(server.draft ?? {});
    if (issues.length > 0) {
      throw Object.assign(new Error('flow/edge_cel failed its publish checks'), { code: 'INVALID_METADATA', status: 422, issues });
    }
    return { success: true };
  }),
  reset: vi.fn(async () => {
    server.log.push('reset');
    server.draft = null;
    return {};
  }),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The source reaches these dynamic imports: their first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import { AutomationsPillar } from './StudioDesignSurface';
import { StudioSaveHarness, pressStudioCancel, pressStudioSave } from './__tests__/studioSaveHarness';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { getMetadataPreview, registerMetadataPreview } from '../metadata-admin/preview-registry';
import { registerMetadataInspector } from '../metadata-admin/inspector-registry';
import { FlowInspector } from '../metadata-admin/inspectors/FlowInspector';
import { t, tFormat } from '../metadata-admin/i18n';
import { toast } from 'sonner';
// The source under test reaches these dynamic imports (the command palette's
// record preview, the drafts panel's lint, the code editor): their first load
// is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })),
);

/** The patch the canvas stand-in's "apply" writes (objectstack#43487). */
let nextPatch: Record<string, unknown> = {};

/** Canvas stand-in: selects the conditional edge, or rewrites its condition. */
function StubCanvas({
  onSelectionChange,
  onPatch,
}: {
  onSelectionChange?: (s: { kind: 'edge' | 'node'; id: string; label?: string }) => void;
  onPatch?: (patch: Record<string, unknown>) => void;
}) {
  return (
    <>
      <button type="button" onClick={() => onSelectionChange?.({ kind: 'edge', id: 'e2', label: 'Decide → End' })}>
        select e2
      </button>
      <button type="button" onClick={() => onSelectionChange?.({ kind: 'edge', id: 'e1', label: 'Start → Decide' })}>
        select e1
      </button>
      <button
        type="button"
        onClick={() =>
          onPatch?.({ edges: [FLOW.edges[0], { ...FLOW.edges[1], condition: "record.name == 'x'" }] })
        }
      >
        fix e2
      </button>
      <button type="button" onClick={() => onSelectionChange?.({ kind: 'node', id: 'start', label: 'Start' })}>
        select start
      </button>
      <button type="button" onClick={() => onPatch?.(nextPatch)}>
        apply
      </button>
    </>
  );
}

const realFlow = getMetadataPreview('flow');
registerMetadataInspector('flow', FlowInspector);

beforeEach(() => {
  server.draft = JSON.parse(JSON.stringify(FLOW));
  server.draftReads = 0;
  server.live = null;
  server.refuse = () => [];
  server.log.length = 0;
  vi.mocked(toast.error).mockClear();
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  registerMetadataPreview('flow', StubCanvas as never);
});

afterEach(() => {
  cleanup();
  if (realFlow) registerMetadataPreview('flow', realFlow);
});

function renderPillar() {
  render(
    <StudioSaveHarness>
      <MemoryRouter initialEntries={[`/studio/${PKG}/metadata/flow/${FLOW.name}`]}>
        <AutomationsPillar packageId={PKG} flowName={FLOW.name} />
      </MemoryRouter>
    </StudioSaveHarness>,
  );
}

describe('Automations page — the edge condition shows the draft\'s served verdict at its path (objectstack#26858)', () => {
  it('the refused edge shows the server message; the other edge shows none', async () => {
    renderPillar();
    fireEvent.click(await screen.findByRole('button', { name: 'select e2' }, { timeout: 8000 }));
    expect(await screen.findByTestId('flow-edge-server-error', {}, { timeout: 8000 })).toHaveTextContent(REFUSAL);

    fireEvent.click(screen.getByRole('button', { name: 'select e1' }));
    await waitFor(() => expect(screen.queryByTestId('flow-edge-server-error')).toBeNull());
  });

  it('the verdict follows the save: after the Save of a fixed condition the refusal goes (objectstack#36511)', async () => {
    renderPillar();
    fireEvent.click(await screen.findByRole('button', { name: 'select e2' }, { timeout: 8000 }));
    await screen.findByTestId('flow-edge-server-error', {}, { timeout: 8000 });
    const readsBefore = server.draftReads;

    fireEvent.click(screen.getByRole('button', { name: 'fix e2' }));
    await pressStudioSave();

    await waitFor(() => expect(mockClient.save).toHaveBeenCalled(), { timeout: 6000 });
    await waitFor(() => expect(server.draftReads).toBeGreaterThan(readsBefore), { timeout: 6000 });
    await waitFor(() => expect(screen.queryByTestId('flow-edge-server-error')).toBeNull(), { timeout: 6000 });
  });
});

describe('Automations page — a condition the Save\'s publish refuses (objectstack#43487)', () => {
  const NULLABLE = 'record.amount > 1000';
  const REASON = '`amount` may be empty: the run fails on an empty value.';
  const heldNaming = (item: string) =>
    tFormat('engine.studio.save.held', 'en', { clause: tFormat('engine.studio.held.inspectorInvalid', 'en', { item }) });
  const TRIGGER = { triggerType: 'record-after-update', objectName: 'deal' };
  type Entry = Record<string, unknown>;

  /** The start step with `config`, then the flow's other steps. */
  const steps = (config: Entry, start: Entry = {}): Entry[] => [{ ...FLOW.nodes[0], config, ...start }, ...FLOW.nodes.slice(1)];
  const edges = (condition: string): Entry[] => [FLOW.edges[0], { ...FLOW.edges[1], condition }];
  const patch = (next: Record<string, unknown>) => {
    nextPatch = next;
    fireEvent.click(screen.getByRole('button', { name: 'apply' }));
  };
  const aside = () => within(screen.getByTestId('auto-config-aside'));

  /** The published flow, no draft pending, whose publish refuses the nullable comparison where it is written. */
  async function openLive(config: Entry): Promise<void> {
    server.draft = null;
    server.live = { ...FLOW, nodes: steps(config), edges: edges("record.name == 'x'") };
    server.refuse = (body) => {
      const [start] = body.nodes as Array<{ config?: { condition?: string } }>;
      return [
        ...(start?.config?.condition === NULLABLE ? [{ path: 'flows[0].nodes[0].config.condition', message: REASON }] : []),
        ...(body.edges as Array<{ condition?: string }>).flatMap((e, i) =>
          e.condition === NULLABLE ? [{ path: `flows[0].edges[${i}].condition`, message: REASON }] : [],
        ),
      ];
    };
    renderPillar();
    await screen.findByRole('button', { name: 'apply' }, { timeout: 8000 });
  }
  const REFUSED_SAVE = ['save', 'publish', 'reset'];

  it('the start condition shows the sentence in place of "Valid CEL", and is not sent again until it changes', async () => {
    await openLive(TRIGGER);
    fireEvent.click(screen.getByRole('button', { name: 'select start' }));
    patch({ nodes: steps({ ...TRIGGER, condition: NULLABLE }) });
    fireEvent.click(await aside().findByRole('button', { name: t('engine.inspector.condition.expression', 'en') }));
    expect(await aside().findByText(t('perm.cel.valid', 'en'), {}, { timeout: 8000 })).toBeInTheDocument();

    await pressStudioSave();
    expect(server.log).toEqual(REFUSED_SAVE);
    await waitFor(() => expect(aside().getByTestId('cel-server-error')).toHaveTextContent(REASON));
    expect(aside().queryByText(t('perm.cel.valid', 'en'))).toBeNull();
    // One fault, one strip: the refusal's own, no "Not ready to save" beside it.
    expect(screen.queryByText(/has an error to fix in its inspector/)).toBeNull();

    await pressStudioSave();
    expect(server.log, 'the same text is not sent again').toEqual(REFUSED_SAVE);
    expect(toast.error).toHaveBeenLastCalledWith(heldNaming('Start'));

    // A reworded step and a moved one are no repair.
    patch({ nodes: steps({ ...TRIGGER, condition: NULLABLE }, { label: 'Kick-off', position: { x: 5, y: 5 } }) });
    await pressStudioSave();
    expect(server.log).toEqual(REFUSED_SAVE);
    expect(toast.error).toHaveBeenLastCalledWith(heldNaming('Kick-off'));

    patch({ nodes: steps({ ...TRIGGER, condition: 'record.amount != null && record.amount > 1000' }) });
    await waitFor(() => expect(aside().queryByTestId('cel-server-error')).toBeNull());
    await pressStudioSave();
    expect(server.log).toEqual([...REFUSED_SAVE, 'save', 'publish']);
  }, 40_000);

  it('a start condition with no record trigger shows it under the plain input', async () => {
    await openLive({});
    fireEvent.click(screen.getByRole('button', { name: 'select start' }));
    patch({ nodes: steps({ condition: NULLABLE }) });
    await pressStudioSave();
    await waitFor(() => expect(aside().getByTestId('flow-condition-server-error')).toHaveTextContent(REASON));
    await pressStudioSave();
    expect(server.log).toEqual(REFUSED_SAVE);
  }, 40_000);

  it('a change to what the condition is judged against sends it again', async () => {
    await openLive(TRIGGER);
    patch({ nodes: steps({ ...TRIGGER, condition: NULLABLE }) });
    await pressStudioSave();
    patch({ nodes: steps({ ...TRIGGER, objectName: 'lead', condition: NULLABLE }) });
    await pressStudioSave();
    expect(server.log).toEqual([...REFUSED_SAVE, ...REFUSED_SAVE]);
  }, 40_000);

  it('an edge condition shows the sentence at that edge, and is not sent again until it changes', async () => {
    await openLive(TRIGGER);
    fireEvent.click(screen.getByRole('button', { name: 'select e2' }));
    patch({ edges: edges(NULLABLE) });
    await pressStudioSave();
    await waitFor(() => expect(screen.getByTestId('flow-edge-server-error')).toHaveTextContent(REASON));

    await pressStudioSave();
    expect(server.log).toEqual(REFUSED_SAVE);
    expect(toast.error, 'an unlabelled connection: the flow').toHaveBeenLastCalledWith(heldNaming('Edge CEL'));

    patch({ edges: [FLOW.edges[0], { ...FLOW.edges[1], condition: NULLABLE, label: 'Big deal' }] });
    await pressStudioSave();
    expect(server.log).toEqual(REFUSED_SAVE);
    expect(toast.error).toHaveBeenLastCalledWith(heldNaming('Big deal'));

    patch({ edges: edges("record.stage == 'won'") });
    await waitFor(() => expect(screen.queryByTestId('flow-edge-server-error')).toBeNull());
    await pressStudioSave();
    expect(server.log).toEqual([...REFUSED_SAVE, 'save', 'publish']);
  }, 40_000);

  it('Cancel drops the refusal: the same text typed again is sent again', async () => {
    await openLive(TRIGGER);
    fireEvent.click(screen.getByRole('button', { name: 'select e2' }));
    patch({ edges: edges(NULLABLE) });
    await pressStudioSave();
    await screen.findByTestId('flow-edge-server-error');

    await pressStudioCancel();
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
    expect(screen.queryByTestId('flow-edge-server-error')).toBeNull();

    patch({ edges: edges(NULLABLE) });
    await pressStudioSave();
    expect(server.log).toEqual([...REFUSED_SAVE, ...REFUSED_SAVE]);
  }, 40_000);

  it('CONTROL: a refusal that names neither keeps its strip, and holds nothing', async () => {
    await openLive(TRIGGER);
    server.refuse = () => [{ path: 'flows[0].nodes[1].config.mode', message: REASON }];
    patch({ nodes: steps(TRIGGER, { label: 'Kick-off' }) });
    await pressStudioSave();
    expect(await screen.findByText(/^Not published\. Check .*the step “Decide”/)).toBeInTheDocument();
    await pressStudioSave();
    expect(server.log).toEqual([...REFUSED_SAVE, ...REFUSED_SAVE]);
  }, 40_000);
});
