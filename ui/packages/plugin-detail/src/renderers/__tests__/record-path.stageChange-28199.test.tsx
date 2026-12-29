/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:path` with `allowStageChange: true` (objectstack#28061, console half
 * objectstack#28199): a stage press asks for confirmation, then writes the
 * status field through the record update with the record's concurrency token;
 * a server refusal is shown in place; a reader who may not edit the status
 * field — and every path that does not opt in — keeps the readout.
 *
 * The last two groups pin objectstack#30075 (ruling: option A): the
 * synthesized strip's path carries the opt-in (since objectstack#35891 the
 * default page places no strip itself; a slotted page places this one),
 * mounted here as the JSON document `buildDefaultPageSchema` emits, through the real
 * `SchemaRenderer`; an authored `highlights` slot keeps its declared value;
 * and a stage the field's blocking `state_machine` cannot reach from the
 * stored value is never offered as a press.
 *
 * The subject is imported relatively and `@object-ui/*` resolves to source
 * through the root vitest alias table, so nothing here reads a `dist/`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { InlineEditProvider, RecordContextProvider, SchemaRenderer, useInlineEdit } from '@object-ui/react';

const { permsStub, perms } = vi.hoisted(() => {
  const perms: { isLoaded: boolean; writeDenied: string[] } = { isLoaded: true, writeDenied: [] };
  return {
    perms,
    permsStub: {
      get isLoaded() { return perms.isLoaded; },
      checkField: (_object: string, field: string, action: string) =>
        action === 'read' ? true : !perms.writeDenied.includes(field),
      check: () => ({ allowed: true }),
      getFieldPermissions: () => [],
      getRowFilter: () => undefined,
      getObjectApiOperations: () => undefined,
      roles: [],
      userId: null,
      systemPermissions: undefined,
      hasCapabilities: () => true,
      can: () => true,
      cannot: () => false,
    },
  };
});

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => permsStub as any };
});

import { RecordPathRenderer } from '../record-path';
import { buildDefaultHighlights, buildDefaultPageSchema } from '../../synth/buildDefaultPageSchema';
// Registers `record:path` for the `SchemaRenderer` mounts below.
import '../../index';

const STAGES = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_review', label: 'In review' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined', terminal: 'lost' as const },
];

const OBJECT_SCHEMA = {
  name: 'crm_quote',
  fields: {
    status: { type: 'select', label: 'Status' },
    amount: { type: 'currency', label: 'Amount' },
  },
};

const VERSION = '2026-10-30T12:00:00.000Z';

function makeDataSource(update: (...args: any[]) => Promise<unknown> = async () => ({})) {
  return { update: vi.fn(update) };
}

interface MountOptions {
  allowStageChange?: boolean;
  canEdit?: boolean;
  dataSource?: ReturnType<typeof makeDataSource>;
  refresh?: () => Promise<void>;
  objectSchema?: Record<string, unknown>;
  editing?: boolean;
}

function EnterEditing() {
  // Puts the page's edit session into editing, the way a field pencil does.
  const inline = useInlineEdit();
  const enter = inline?.enter;
  React.useEffect(() => { enter?.(); }, [enter]);
  return null;
}

function mount(opts: MountOptions = {}) {
  const dataSource = opts.dataSource ?? makeDataSource();
  const refresh = opts.refresh ?? vi.fn(async () => {});
  const schema: Record<string, unknown> = { statusField: 'status', stages: STAGES };
  if (opts.allowStageChange !== undefined) schema.allowStageChange = opts.allowStageChange;
  const r = render(
    <RecordContextProvider
      objectName="crm_quote"
      recordId="q1"
      data={{ id: 'q1', status: 'draft', updated_at: VERSION }}
      objectSchema={opts.objectSchema ?? OBJECT_SCHEMA}
      dataSource={dataSource as any}
      reread={refresh}
    >
      <InlineEditProvider canEdit={opts.canEdit ?? true}>
        {opts.editing && <EnterEditing />}
        <RecordPathRenderer schema={schema as never} />
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { ...r, dataSource, refresh };
}

/** Both rows (desktop + phone) are in the DOM; the first is the desktop rail. */
const rows = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll('[role="list"]')) as HTMLElement[];

async function pressAndConfirm(container: HTMLElement, stageLabel: string) {
  fireEvent.click(within(rows(container)[0]).getByRole('button', { name: `Move to ${stageLabel}` }));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText(`Move this record to ${stageLabel}?`)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
}

beforeEach(() => {
  perms.isLoaded = true;
  perms.writeDenied = [];
});

// objectstack#35928 — the stage confirm asks which flows the move would start.
// Answered here as a deployment without that read (501), so the confirm reads as
// it does without it and no request leaves for the network.
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 501, json: async () => ({}) })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('record:path allowStageChange — a press writes the stage', () => {
  it('every stage but the current one is a button, on both rows', () => {
    const { container } = mount({ allowStageChange: true });
    for (const row of rows(container)) {
      const names = within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
      expect(names).toEqual(['Move to In review', 'Move to Accepted', 'Move to Declined']);
      // The listitem semantics and the state names stay as they were.
      expect(row.querySelector('[aria-current="step"]')).toHaveAttribute('aria-label', 'Draft, current stage');
    }
  });

  it('confirming writes { statusField: value } through update with the record version, then re-reads', async () => {
    const { container, dataSource, refresh } = mount({ allowStageChange: true });
    await pressAndConfirm(container, 'In review');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update).toHaveBeenCalledWith('crm_quote', 'q1', { status: 'in_review' }, { ifMatch: VERSION });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(container.querySelector('[data-stage-change-refusal]')).toBeNull();
  });

  it('cancelling the confirmation writes nothing', async () => {
    const { container, dataSource } = mount({ allowStageChange: true });
    fireEvent.click(within(rows(container)[0]).getByRole('button', { name: 'Move to Accepted' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});

describe('record:path allowStageChange — a refusal renders in place', () => {
  it('an illegal state_machine transition shows the server\'s sentence under the path', async () => {
    const refusal = Object.assign(new Error('VALIDATION_FAILED'), {
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'status', code: 'state_machine', message: 'A quote cannot go from Draft to Accepted.' }],
    });
    const { container, refresh } = mount({
      allowStageChange: true,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'Accepted');
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveAttribute('data-stage-change-refusal');
    expect(within(alert).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'A quote cannot go from Draft to Accepted.',
    ]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a required field elsewhere on the record is named by its label', async () => {
    const refusal = Object.assign(new Error('VALIDATION_FAILED'), {
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'amount', code: 'required', message: 'is required to accept a quote' }],
    });
    const { container } = mount({
      allowStageChange: true,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'Accepted');
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveTextContent('Amount: is required to accept a quote');
  });

  it('a permission refusal reads as a fixed line, not the raw 403 text', async () => {
    const refusal = Object.assign(new Error('[Security] PERMISSION_DENIED: no update on crm_quote'), {
      httpStatus: 403,
      code: 'PERMISSION_DENIED',
    });
    const { container } = mount({
      allowStageChange: true,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'In review');
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveTextContent("You don't have permission to change this record's stage.");
  });

  it('a stale concurrency token says so and re-reads the record', async () => {
    const refusal = Object.assign(new Error('CONCURRENT_UPDATE'), { code: 'CONCURRENT_UPDATE' });
    const { container, refresh } = mount({
      allowStageChange: true,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'In review');
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveTextContent('Someone else changed this record');
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('the next press clears the last refusal', async () => {
    const refusal = Object.assign(new Error('nope'), { code: 'VALIDATION_FAILED', fields: [{ field: 'status', message: 'Not from here.' }] });
    const { container } = mount({
      allowStageChange: true,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'Accepted');
    await within(container).findByRole('alert');
    fireEvent.click(within(rows(container)[0]).getByRole('button', { name: 'Move to In review' }));
    expect(within(container).queryByRole('alert')).toBeNull();
  });
});

describe('record:path allowStageChange — who sees the readout', () => {
  const noButtons = (container: HTMLElement) => {
    for (const row of rows(container)) {
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
      expect(row.querySelectorAll('button,[tabindex]')).toHaveLength(0);
    }
  };

  it('control: the opt-in absent keeps the readout, for a reader who could edit', () => {
    const { container } = mount({});
    expect(rows(container)).toHaveLength(2);
    noButtons(container);
  });

  it('control: the opt-in false keeps the readout', () => {
    noButtons(mount({ allowStageChange: false }).container);
  });

  it('a reader the page may not let edit this record sees the readout', () => {
    noButtons(mount({ allowStageChange: true, canEdit: false }).container);
  });

  it('a reader without the edit grant on the status field sees the readout', () => {
    perms.writeDenied = ['status'];
    noButtons(mount({ allowStageChange: true }).container);
  });

  it('a read-only status field is never pressable', () => {
    noButtons(
      mount({
        allowStageChange: true,
        objectSchema: { name: 'crm_quote', fields: { status: { type: 'select', readonly: true } } },
      }).container,
    );
  });

  it('while the record\'s inline edit holds a draft, the path is a readout', async () => {
    const { container } = mount({ allowStageChange: true, editing: true });
    await waitFor(() => noButtons(container));
  });
});

/** The object as a host binds it: a stage picklist the default page derives its path from. */
const QUOTE_DEF = {
  name: 'crm_quote',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: {
      type: 'select',
      label: 'Status',
      options: STAGES.map(({ value, label }) => ({ value, label })),
    },
    amount: { type: 'currency', label: 'Amount' },
  },
  stageField: 'status',
};

/** A blocking machine: from draft only in_review (or declined); never straight to accepted. */
const MACHINE = {
  type: 'state_machine',
  name: 'quote_flow',
  field: 'status',
  message: 'A quote cannot skip review.',
  transitions: { draft: ['in_review', 'declined'], in_review: ['accepted', 'declined'] },
};

/**
 * A slotted page placing the default strip (`buildDefaultHighlights` into the
 * `highlights` slot). Since objectstack#35891 the default page draws no strip
 * of its own; the sub-builder's path, which these pins read, is unchanged.
 */
const stripPage = (def: unknown): any =>
  buildDefaultPageSchema(def as never, { slots: { highlights: buildDefaultHighlights(def as never) } } as never);

/** Every `record:path` node among a synthesized page's top-level components. */
const pathNodesOf = (page: any): any[] =>
  page.regions[0].components.filter((c: any) => c?.type === 'record:path');

function mountNode(node: unknown, opts: Omit<MountOptions, 'allowStageChange'> = {}) {
  const dataSource = opts.dataSource ?? makeDataSource();
  const refresh = opts.refresh ?? vi.fn(async () => {});
  const r = render(
    <RecordContextProvider
      objectName="crm_quote"
      recordId="q1"
      data={{ id: 'q1', status: 'draft', updated_at: VERSION }}
      objectSchema={opts.objectSchema ?? QUOTE_DEF}
      dataSource={dataSource as any}
      reread={refresh}
    >
      <InlineEditProvider canEdit={opts.canEdit ?? true}>
        <SchemaRenderer schema={node as never} />
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { ...r, dataSource, refresh };
}

const buttonNames = (row: HTMLElement): (string | null)[] =>
  within(row).queryAllByRole('button').map((b) => b.getAttribute('aria-label'));

describe('#30075 the synthesized strip turns click-to-advance on', () => {
  it('the synthesized strip writes allowStageChange: true on its path node', () => {
    const [path] = pathNodesOf(stripPage(QUOTE_DEF));
    expect(path.properties).toMatchObject({ statusField: 'status', allowStageChange: true });
  });

  it('a reader who may edit the stage field gets a press, with a confirmation, through the record update', async () => {
    const [path] = pathNodesOf(stripPage(QUOTE_DEF));
    const { container, dataSource, refresh } = mountNode(path);
    expect(rows(container)).toHaveLength(2);
    for (const row of rows(container)) {
      expect(buttonNames(row)).toEqual(['Move to In review', 'Move to Accepted', 'Move to Declined']);
    }
    fireEvent.click(within(rows(container)[0]).getByRole('button', { name: 'Move to In review' }));
    // Nothing is written before the reader confirms.
    const dialog = await screen.findByRole('alertdialog');
    expect(dataSource.update).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update).toHaveBeenCalledWith('crm_quote', 'q1', { status: 'in_review' }, { ifMatch: VERSION });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('a reader the page may not let edit this record keeps the read-only path', () => {
    const [path] = pathNodesOf(stripPage(QUOTE_DEF));
    const { container } = mountNode(path, { canEdit: false });
    expect(rows(container)).toHaveLength(2);
    for (const row of rows(container)) expect(row.querySelectorAll('button,[tabindex]')).toHaveLength(0);
  });

  it('a reader without the edit grant on the stage field keeps the read-only path', () => {
    perms.writeDenied = ['status'];
    const [path] = pathNodesOf(stripPage(QUOTE_DEF));
    const { container } = mountNode(path);
    expect(rows(container)).toHaveLength(2);
    for (const row of rows(container)) expect(row.querySelectorAll('button,[tabindex]')).toHaveLength(0);
  });

  it.each([true, false])('an authored highlights slot keeps its declared allowStageChange: %s', (declared) => {
    const authored = { type: 'record:path', properties: { statusField: 'status', stages: STAGES, allowStageChange: declared } };
    const page = buildDefaultPageSchema(QUOTE_DEF as never, { slots: { highlights: [authored] } } as never);
    const [path] = pathNodesOf(page);
    expect(path.properties.allowStageChange).toBe(declared);
    const { container } = mountNode(path);
    const names = buttonNames(rows(container)[0]);
    expect(names.length > 0).toBe(declared);
  });

  it('an authored highlights slot that leaves the key out keeps the readout', () => {
    const authored = { type: 'record:path', properties: { statusField: 'status', stages: STAGES } };
    const page = buildDefaultPageSchema(QUOTE_DEF as never, { slots: { highlights: [authored] } } as never);
    const [path] = pathNodesOf(page);
    expect('allowStageChange' in path.properties).toBe(false);
    for (const row of rows(mountNode(path).container)) expect(buttonNames(row)).toEqual([]);
  });
});

describe('#30075 the press offers only the moves the field\'s state machine admits', () => {
  const MACHINED = { ...QUOTE_DEF, validations: [MACHINE] };

  it('a stage the machine cannot reach from the stored value is a readout, not a button', () => {
    const [path] = pathNodesOf(stripPage(MACHINED));
    const { container } = mountNode(path, { objectSchema: MACHINED });
    for (const row of rows(container)) {
      expect(buttonNames(row)).toEqual(['Move to In review', 'Move to Declined']);
      // The unreachable stage is still drawn, as a plain listitem.
      expect(within(row).getByText('Accepted').closest('button')).toBeNull();
    }
  });

  it('control: a warning-severity machine does not narrow the press (the server would not refuse)', () => {
    const warned = { ...QUOTE_DEF, validations: [{ ...MACHINE, severity: 'warning' }] };
    const [path] = pathNodesOf(stripPage(warned));
    const { container } = mountNode(path, { objectSchema: warned });
    expect(buttonNames(rows(container)[0])).toEqual(['Move to In review', 'Move to Accepted', 'Move to Declined']);
  });

  it('a move the server still refuses (here a required field elsewhere) is shown in place, nothing else changes', async () => {
    const refusal = Object.assign(new Error('VALIDATION_FAILED'), {
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'amount', code: 'required', message: 'is required to send a quote for review' }],
    });
    const [path] = pathNodesOf(stripPage(MACHINED));
    const { container, refresh } = mountNode(path, {
      objectSchema: MACHINED,
      dataSource: makeDataSource(async () => { throw refusal; }),
    });
    await pressAndConfirm(container, 'In review');
    const alert = await within(container).findByRole('alert');
    expect(alert).toHaveTextContent('Amount: is required to send a quote for review');
    expect(refresh).not.toHaveBeenCalled();
    for (const row of rows(container)) {
      expect(row.querySelector('[aria-current="step"]')).toHaveAttribute('aria-label', 'Draft, current stage');
    }
  });
});

describe('record:path allowStageChange — a status field carrying an expression (objectstack#31759)', () => {
  const noButtons = (container: HTMLElement) => {
    for (const row of rows(container)) {
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
    }
  };

  it('is never pressable: the engine computes it on every write, so a pressed stage would not stand', () => {
    noButtons(
      mount({
        allowStageChange: true,
        objectSchema: { name: 'crm_quote', fields: { status: { type: 'select', expression: "record.amount > 0 ? 'sent' : 'draft'" } } },
      }).container,
    );
  });
});

// objectstack#35928 — under its sentence the confirm names the flows the move
// would start (`POST /api/v1/automation/_record-starts`, read through
// `../stageChangeStarts`, the reader the list cell's confirm shares); no flows,
// a refused read and a malformed answer leave the sentence alone.
describe('record:path allowStageChange — the confirmation names the flows the move starts (objectstack#35928)', () => {
  const CLOSURE = { name: 'closure', label: 'Closure Sign-off', startsApproval: true };
  const NOTIFY = { name: 'notify_owner', label: 'Notify Owner', startsApproval: false };
  type StartsAnswer = { status: number; body: unknown } | 'network-error';

  /** The global `fetch`, answering the read with `answer` and recording every request. */
  function installStartsFetch(answer: StartsAnswer) {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { body?: unknown }) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (answer === 'network-error') throw new TypeError('Failed to fetch');
      return { ok: answer.status < 400, status: answer.status, json: async () => answer.body };
    }));
    return calls;
  }
  const listed = (flows: unknown[]): StartsAnswer => ({ status: 200, body: { success: true, data: { flows } } });
  const startsCalls = (calls: Array<{ url: string }>) => calls.filter((c) => c.url === '/api/v1/automation/_record-starts');
  /** Let an answer that arrived land before reading that nothing was drawn for it. */
  const settle = () => new Promise((r) => setTimeout(r, 0));

  async function openConfirm(): Promise<HTMLElement> {
    const { container } = mount({ allowStageChange: true });
    fireEvent.click(within(rows(container)[0]).getByRole('button', { name: 'Move to Accepted' }));
    return screen.findByRole('alertdialog');
  }

  it('list: asks for the record and the move, and names each flow under the sentence, approval marked', async () => {
    const calls = installStartsFetch(listed([CLOSURE, NOTIFY]));
    const dialog = await openConfirm();
    const list = await within(dialog).findByTestId('stage-change-starts');
    expect(within(dialog).getByText('Move this record to Accepted?')).toBeInTheDocument();
    expect(list).toHaveTextContent('Saving this change starts these flows:');
    const closure = list.querySelector('[data-stage-change-start="closure"]')!;
    const notify = list.querySelector('[data-stage-change-start="notify_owner"]')!;
    expect(closure).toHaveTextContent('Closure Sign-off');
    expect(closure.querySelector('[data-stage-change-start-approval]')).toHaveTextContent('starts an approval');
    expect(notify).toHaveTextContent('Notify Owner');
    expect(notify.querySelector('[data-stage-change-start-approval]')).toBeNull();
    expect(startsCalls(calls).map((c: any) => c.body)).toEqual([{ object: 'crm_quote', recordId: 'q1', changes: { status: 'accepted' } }]);
  });

  it('empty: no flows answered draws no list, and the sentence stands alone', async () => {
    const calls = installStartsFetch(listed([]));
    const dialog = await openConfirm();
    await waitFor(() => expect(startsCalls(calls)).toHaveLength(1));
    await settle();
    expect(within(dialog).queryByTestId('stage-change-starts')).toBeNull();
    expect(within(dialog).getByText('Move this record to Accepted?')).toBeInTheDocument();
  });

  it('failure: a refused read, a network error and a malformed answer each draw no list', async () => {
    const answers: StartsAnswer[] = [
      { status: 404, body: { success: false, error: { code: 'RECORD_NOT_FOUND', message: 'no' } } },
      'network-error',
      { status: 200, body: { flows: [CLOSURE] } },
    ];
    for (const answer of answers) {
      const calls = installStartsFetch(answer);
      const dialog = await openConfirm();
      await waitFor(() => expect(startsCalls(calls)).toHaveLength(1));
      await settle();
      expect(within(dialog).queryByTestId('stage-change-starts')).toBeNull();
      expect(within(dialog).getByText('Move this record to Accepted?')).toBeInTheDocument();
      cleanup();
    }
  });
});
