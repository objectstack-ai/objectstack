// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Render regression for the run-observability UI (framework #2581 + this fix):
// the automation engine sends a run-level `error` as a plain STRING
// (`ExecutionLog.error`). The panel previously read `.message` off it and so
// dropped the failure reason — the single most useful thing about a failed run.
// This asserts a failed run's string reason actually reaches the DOM.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ExecutionStatus, ExecutionStepLogSchema } from '@objectstack/spec/automation';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { FlowRunsPanel, fetchFlowRuns } from './FlowRunsPanel';

await loadStudioCatalogue('zh');

const FAILED_RUN = {
  id: 'run_run_dfc987a9',
  status: 'failed',
  startedAt: '2026-07-04T13:51:13.000Z',
  durationMs: 12,
  trigger: { type: '' },
  steps: [], // durable history rows carry no step detail
  // The engine's run-level error IS a string (not { message }).
  error: "Node 'guarded_push' failed: catch region failed — Access denied",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FlowRunsPanel (render)', () => {
  it('shows a failed run and its string failure reason', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [FAILED_RUN] } }), { status: 200 })),
    );

    render(<FlowRunsPanel flowName="showcase_resilient_sync" />);

    // Status renders collapsed…
    expect(await screen.findByText('Failed')).toBeTruthy();

    // …expand the run to reveal the reason. The run row is the button carrying
    // aria-expanded (the Refresh control does not), so it is unambiguous.
    fireEvent.click(screen.getByRole('button', { expanded: false }));

    // The string reason must now be in the DOM (pre-fix it was silently dropped).
    expect(await screen.findByText(/catch region failed/)).toBeTruthy();
  });

  // #1505: a loop's body steps used to render as a flat, indistinguishable
  // repeat of the same node ids. They must now nest under per-iteration headers.
  it('nests loop body steps under per-iteration headers', async () => {
    const LOOP_RUN = {
      id: 'run_loop_01',
      status: 'completed',
      startedAt: '2026-07-04T13:51:13.000Z',
      durationMs: 30,
      trigger: { type: 'manual' },
      steps: [
        { nodeId: 'start', nodeType: 'start', status: 'success' },
        { nodeId: 'each_order', nodeType: 'loop', status: 'success' },
        { nodeId: 'charge', nodeType: 'http', status: 'success', parentNodeId: 'each_order', iteration: 0, regionKind: 'loop-body' },
        { nodeId: 'charge', nodeType: 'http', status: 'success', parentNodeId: 'each_order', iteration: 1, regionKind: 'loop-body' },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [LOOP_RUN] } }), { status: 200 })),
    );

    render(<FlowRunsPanel flowName="charge_orders" />);
    fireEvent.click(await screen.findByRole('button', { expanded: false }));

    // Each iteration gets its own header, so the two runs of the body are
    // distinguishable rather than a flat repeat of `charge`.
    expect(await screen.findByText('Iteration 1')).toBeTruthy();
    expect(screen.getByText('Iteration 2')).toBeTruthy();
    // The loop container renders once; its body step renders once per iteration.
    expect(screen.getByText('each_order')).toBeTruthy();
    expect(screen.getAllByText('charge')).toHaveLength(2);
  });

  // objectui#7614: since objectstack#14414 a branch step of a `parallel` inside
  // a loop body carries the branch on `branch` and the row on `iteration`. The
  // two branches of one row must get two headers; a key on `iteration` merged
  // them under one header numbered by the row.
  it('gives each parallel branch inside a loop row its own header, naming branch and row', async () => {
    const LOOP_PARALLEL_RUN = {
      id: 'run_loop_par_01',
      status: 'completed',
      startedAt: '2026-07-04T13:51:13.000Z',
      durationMs: 30,
      trigger: { type: 'manual' },
      steps: [
        { nodeId: 'each_order', nodeType: 'loop', status: 'success' },
        { nodeId: 'fan_out', nodeType: 'parallel', status: 'success', parentNodeId: 'each_order', iteration: 0, regionKind: 'loop-body' },
        { nodeId: 'charge', nodeType: 'http', status: 'success', parentNodeId: 'fan_out', iteration: 0, branch: 0, regionKind: 'parallel-branch' },
        { nodeId: 'notify', nodeType: 'http', status: 'success', parentNodeId: 'fan_out', iteration: 0, branch: 1, regionKind: 'parallel-branch' },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [LOOP_PARALLEL_RUN] } }), { status: 200 })),
    );

    render(<FlowRunsPanel flowName="charge_orders" />);
    fireEvent.click(await screen.findByRole('button', { expanded: false }));

    expect(await screen.findByText('Iteration 1')).toBeTruthy();
    expect(screen.getByText('Branch 1 · Iteration 1')).toBeTruthy();
    expect(screen.getByText('Branch 2 · Iteration 1')).toBeTruthy();
  });

  // #3407: a step that legally stripped a write (readonly / readonlyWhen) is
  // reported by the engine as `success` + a step `warnings[]`. The panel must
  // surface the warning text — the whole point of the fix is that the dropped
  // write is no longer silent — without demoting the step out of `success`.
  it('renders step warnings amber while the step stays success', async () => {
    const WARN_RUN = {
      id: 'run_warn_01',
      status: 'completed',
      startedAt: '2026-07-04T13:51:13.000Z',
      durationMs: 8,
      trigger: { type: 'manual' },
      steps: [
        {
          nodeId: 'stamp_approval',
          nodeType: 'update_record',
          status: 'success',
          warnings: ["update_record(crm_opportunity): field 'approval_status' is read-only — write ignored"],
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [WARN_RUN] } }), { status: 200 })),
    );

    render(<FlowRunsPanel flowName="approval_flow" />);
    fireEvent.click(await screen.findByRole('button', { expanded: false }));

    // The warning text reaches the DOM (pre-fix it only existed in server logs).
    expect(await screen.findByText(/approval_status.*read-only/)).toBeTruthy();
    // The step keeps its success status — the strip is legal, not a failure.
    expect(screen.getByText('Success')).toBeTruthy();
    expect(screen.queryByText('Failed')).toBeNull();
  });
});

// objectstack#34818 item 9 — the empty Runs tab says which of its two causes
// holds when the host knows: a flow never published says how runs come to be
// listed and asks the engine nothing; a published flow whose read fails names
// the engine alone. A host that does not know keeps the sentence naming both.
describe('FlowRunsPanel — why the list is empty (objectstack#34818)', () => {
  it('an unpublished flow says to publish and turn it on, and fetches nothing', () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    render(<FlowRunsPanel flowName="xin_huiyi_tixing" published={false} />);
    expect(screen.getByTestId('flow-runs-unpublished').textContent).toBe(
      'Publish and turn on this flow, and each of its runs is listed here.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a published flow whose read fails names the engine alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    render(<FlowRunsPanel flowName="xin_huiyi_tixing" published />);
    const line = await screen.findByTestId('flow-runs-unavailable');
    expect(line.textContent).toMatch(/automation engine is not answering/);
    expect(line.textContent).not.toMatch(/published/);
  });

  it('control: a host that does not know keeps the sentence naming both causes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    render(<FlowRunsPanel flowName="xin_huiyi_tixing" />);
    expect((await screen.findByTestId('flow-runs-unavailable')).textContent).toMatch(/offline or this flow hasn’t been published/);
  });

  it('control: a published flow with no runs still says "No runs yet."', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { runs: [] } }), { status: 200 })));
    render(<FlowRunsPanel flowName="xin_huiyi_tixing" published />);
    expect(await screen.findByText('No runs yet.')).toBeTruthy();
  });
});

// Two packages may each hold a flow of one name: the bare name is then refused
// (409), so the panel lists the runs of the package whose flow is open.
describe('FlowRunsPanel — whose runs (objectstack#42773)', () => {
  const PACKAGES = { data: { packages: [
    { manifest: { id: 'com.acme.notes', namespace: 'notes' }, writable: true },
    { manifest: { id: 'com.acme.memos', namespace: 'memos' }, writable: true },
    { manifest: { id: 'com.acme.bare' }, writable: true },
  ] } };
  const stub = () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/packages/summary')) return new Response(JSON.stringify(PACKAGES), { status: 200 });
      if (url.endsWith('/automation/actions')) return new Response(null, { status: 404 }); // the step names, not whose runs
      asked.push(url.replace(/^.*\/automation\//, ''));
      const owner = /automation\/(notes|memos)\/shared_note\/runs/.exec(url)?.[1];
      return owner
        ? new Response(JSON.stringify({ data: { runs: [{ id: `run_${owner}`, status: owner === 'notes' ? 'failed' : 'completed' }] } }), { status: 200 })
        : new Response(JSON.stringify({ error: { code: 'RESOURCE_CONFLICT' } }), { status: 409 });
    }));
    return asked;
  };

  it("lists the open package's own runs, and re-reads for the other package", async () => {
    const asked = stub();
    const { rerender } = render(<FlowRunsPanel flowName="shared_note" packageId="com.acme.notes" published />);
    expect(await screen.findByText('Failed')).toBeTruthy();
    rerender(<FlowRunsPanel flowName="shared_note" packageId="com.acme.memos" published />);
    expect(await screen.findByText('Completed')).toBeTruthy();
    expect(screen.queryByText('Failed')).toBeNull();
    expect(asked).toEqual(['notes/shared_note/runs?limit=25', 'memos/shared_note/runs?limit=25']);
  });

  it('control: no package, a package with no namespace, or a flow named like a sub-route asks by the bare name', async () => {
    const asked = stub();
    expect(await fetchFlowRuns('shared_note')).toBeNull();
    expect(await fetchFlowRuns('shared_note', undefined, 'com.acme.bare')).toBeNull();
    expect(await fetchFlowRuns('runs', undefined, 'com.acme.notes')).toBeNull();
    expect(asked).toEqual(['shared_note/runs?limit=25', 'shared_note/runs?limit=25', 'runs/runs?limit=25']);
  });
});

// A refusal is an answer: the panel shows its sentence as sent, and keeps "the
// engine is not answering" for a read nothing answered.
describe('FlowRunsPanel — a refused read (objectstack#42774)', () => {
  const refusal = 'Flow "shared_note" is held by 2 packages. Address it by its package.';
  const answer = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('a 409 reads as the server’s sentence, not as an engine that is not answering', async () => {
    answer(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: refusal } });
    render(<FlowRunsPanel flowName="shared_note" published />);
    await waitFor(() => expect(screen.getByTestId('flow-runs-refused').textContent).toBe(refusal));
    expect(screen.queryByTestId('flow-runs-unavailable')).toBeNull();
  });

  it('a refresh after the refusal is lifted lists the runs', async () => {
    answer(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: refusal } });
    render(<FlowRunsPanel flowName="shared_note" published />);
    await screen.findByTestId('flow-runs-refused');
    answer(200, { data: { runs: [{ id: 'run_1', status: 'completed' }] } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh run history' }));
    expect(await screen.findByText('Completed')).toBeTruthy();
    expect(screen.queryByTestId('flow-runs-refused')).toBeNull();
  });

  it.each([404, 501])('control: a %s with a message still reads as an engine that is not answering', async (status) => {
    answer(status, { success: false, error: { code: 'NOT_FOUND', message: 'no such route' } });
    render(<FlowRunsPanel flowName="shared_note" published />);
    await waitFor(() => expect(screen.getByTestId('flow-runs-unavailable').textContent).toMatch(/not answering/));
  });

  it('control: a connection that fails reads as an engine that is not answering', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(<FlowRunsPanel flowName="shared_note" published />);
    await waitFor(() => expect(screen.getByTestId('flow-runs-unavailable').textContent).toMatch(/not answering/));
  });
});

// objectstack#44760 — the panel printed the engine's codes: `SUCCESS`,
// `CREATE_RECORD`, `trigger record-after-create`.
describe('FlowRunsPanel — statuses, node types and triggers in words (objectstack#44760)', () => {
  /** The panel's text with `runs` listed and the first one expanded. */
  async function panelText(run: Record<string, unknown>, locale: string, nodes?: readonly unknown[]): Promise<string> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [{ id: 'r1', startedAt: '2026-12-24T08:00:00.000Z', ...run }] } }), { status: 200 })),
    );
    const { container, unmount } = render(<FlowRunsPanel flowName="follow_up" published nodes={nodes} locale={locale} />);
    fireEvent.click(await screen.findByRole('button', { expanded: false }));
    const text = container.textContent ?? '';
    unmount();
    return text;
  }

  const steps = (...rows: Array<[status: string, nodeType: string]>) =>
    rows.map(([status, nodeType], i) => ({ nodeId: `n${i}`, nodeType, status }));

  it('zh: a step reads its status and its node type as the palette names it', async () => {
    const text = await panelText(
      { status: 'failed', steps: steps(['success', 'create_record'], ['failure', 'notify'], ['skipped', 'decision'], ['success', 'start']) },
      'zh-CN',
    );
    for (const row of ['成功n0创建记录', '失败n1通知', '已跳过n2条件分支', '成功n3开始']) expect(text).toContain(row);
    expect(text).not.toMatch(/success|failure|skipped|create_record|notify|decision/);
  });

  it('en: the same in English, and nothing upper-cased', async () => {
    const text = await panelText(
      { status: 'failed', steps: steps(['success', 'create_record'], ['failure', 'notify'], ['skipped', 'decision'], ['success', 'start']) },
      'en-US',
    );
    for (const row of ['Successn0Create record', 'Failedn1Notify', 'Skippedn2Decision', 'Successn3Start']) expect(text).toContain(row);
  });

  it('a node type the palette does not know keeps its own code', async () => {
    for (const locale of ['zh-CN', 'en-US']) {
      expect(await panelText({ status: 'completed', steps: steps(['success', 'acme_sms_blast']) }, locale)).toContain('n0acme_sms_blast');
    }
  });

  it('a type only the engine lists reads by its descriptor’s name, in Chinese by the designer’s own where it has one', async () => {
    const actions = [
      { type: 'map', name: 'Map' },
      { type: 'save_notice', name: 'Save notice' },
      { type: 'approval_revise', name: 'Revise Window' },
      { type: 'acme_sms_blast', name: 'Send a text message' },
    ];
    const runs = [{ id: 'r1', status: 'completed', steps: steps(...actions.map(({ type }): [string, string] => ['success', type])) }];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => new Response(JSON.stringify({ success: true, data: String(url).endsWith('/automation/actions') ? { actions } : { runs } }), { status: 200 })),
    );
    for (const [locale, names] of [
      ['en-US', ['Map', 'Save notice', 'Revise Window', 'Send a text message']],
      ['zh-CN', ['逐项映射', '保存提示', '修订窗口', 'Send a text message']],
    ] as const) {
      const { unmount } = render(<FlowRunsPanel flowName="follow_up" published locale={locale} />);
      fireEvent.click(await screen.findByRole('button', { expanded: false }));
      expect(await screen.findByText('Send a text message')).toBeTruthy();
      for (const name of names) expect(screen.getByText(name)).toBeTruthy();
      unmount();
    }
  });

  it('a step that already reads as its type does not say it twice', async () => {
    const run = { status: 'completed', steps: [{ nodeId: 'make', nodeType: 'create_record', status: 'success' }] };
    const text = await panelText(run, 'zh-CN', [{ id: 'make', type: 'create_record' }]);
    expect(text.split('创建记录')).toHaveLength(2);
  });

  it('every status the spec gives a run and a step has a word in both languages', async () => {
    for (const status of ExecutionStatus.options) {
      expect(await panelText({ status }, 'zh-CN'), status).not.toContain(status);
      expect(await panelText({ status }, 'en-US'), status).not.toContain(status);
    }
    for (const status of ExecutionStepLogSchema.shape.status.options) {
      const run = { status: 'completed', steps: steps([status, 'acme_sms_blast']) };
      expect(await panelText(run, 'zh-CN'), status).not.toContain(status);
      expect(await panelText(run, 'en-US'), status).not.toContain(status);
    }
    // One the spec does not name reads as it came.
    expect(await panelText({ status: 'hibernating' }, 'zh-CN')).toContain('hibernating');
  });

  it('the trigger reads as the Start node names it; an unknown one as it came', async () => {
    const line = (type: string, locale: string) => panelText({ status: 'completed', trigger: { type } }, locale);
    expect(await line('record-after-create', 'zh-CN')).toContain('触发方式：记录创建后');
    expect(await line('schedule', 'zh-CN')).toContain('触发方式：定时');
    expect(await line('record-after-create', 'en-US')).toContain('trigger: Record created');
    for (const [type, zh, en] of [
      ['record-before-create', '记录创建前', 'Record before create'],
      ['record-before-insert', '记录创建前', 'Record before create'],
      ['record-before-write', '记录创建或更新前', 'Record before create or update'],
      ['record-before-delete', '记录删除前', 'Record before delete'],
      ['record-after-insert', '记录创建后', 'Record created'],
      ['record_change', '记录变更', 'Record changed'],
    ]) {
      expect(await line(type, 'zh-CN'), type).toContain(`触发方式：${zh}`);
      expect(await line(type, 'en-US'), type).toContain(`trigger: ${en}`);
    }
    expect(await line('acme.event', 'zh-CN')).toContain('触发方式：acme.event');
  });
});

describe('FlowRunsPanel — a completed run with failed steps (objectstack#45767)', () => {
  const headerOf = async (run: Record<string, unknown>, locale: string) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ success: true, data: { runs: [{ id: 'r1', startedAt: '2026-12-26T04:00:00.000Z', steps: [], ...run }] } }),
      { status: 200 },
    )));
    const { unmount } = render(<FlowRunsPanel flowName="nightly" locale={locale} />);
    const row = await screen.findByRole('button', { expanded: false });
    const read = { text: row.textContent ?? '', green: row.innerHTML.includes('emerald') };
    unmount();
    return read;
  };

  it('says how many steps failed, and is not green', async () => {
    const run = { status: 'completed', summary: { failed: 2 } };
    expect(await headerOf(run, 'zh-CN')).toEqual({ text: expect.stringContaining('已完成，有 2 步失败'), green: false });
    expect(await headerOf(run, 'en-US')).toEqual({ text: expect.stringContaining('Completed, failed steps: 2'), green: false });
  });

  it('stays plain and green with none, or with no count', async () => {
    for (const summary of [{ failed: 0 }, {}, undefined]) {
      const read = await headerOf({ status: 'completed', summary }, 'en-US');
      expect(read.green).toBe(true);
      expect(read.text).not.toContain('failed steps');
    }
  });

  it('a failed run keeps its own word', async () => {
    expect((await headerOf({ status: 'failed', summary: { failed: 1 } }, 'en-US')).text).toMatch(/^Failed/);
  });
});
