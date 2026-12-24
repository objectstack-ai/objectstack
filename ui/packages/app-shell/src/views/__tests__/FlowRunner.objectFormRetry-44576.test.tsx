// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#44576 — measurement on main: does a second Save store a second record? */
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { registerAllFields } from '@object-ui/fields';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }));

await import('@object-ui/plugin-form');
const { FlowRunner } = await import('../FlowRunner');
type ScreenSpec = import('../FlowRunner').ScreenFlowState['screen'];

registerAllFields();

const ACCOUNT = { name: 'crm_account', fields: { name: { type: 'text', label: 'Name' } } };
const LINE = {
  name: 'crm_line',
  fields: {
    qty: { type: 'number', label: 'Qty' },
    account: { type: 'master_detail', label: 'Account', reference: 'crm_account' },
  },
};
const SCREEN: ScreenSpec = {
  nodeId: 'customer', title: 'Customer', kind: 'object-form', objectName: 'crm_account',
  mode: 'create', idVariable: 'account_id', defaults: { name: 'Acme' },
} as ScreenSpec;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refused = () => json(503, { success: false, error: { code: 'STORE_UNAVAILABLE', message: 'Store unavailable' } });

function mount(opts: { resume: () => Promise<Response>; position: () => Promise<Response>; lines?: boolean }) {
  let minted = 0;
  const ds: any = {
    getObjectSchema: vi.fn(async (o: string) => (o === 'crm_line' ? LINE : ACCOUNT)),
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async (_o: string, d: any) => ({ id: `acc_${++minted}`, ...d })),
    update: vi.fn(),
    batchTransaction: vi.fn(async (ops: any[]) => ({ results: ops.map((op) => ({ id: `acc_${++minted}`, ...op.data })) })),
  };
  const resumes: string[] = [];
  const authFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { resumes.push(String(init.body)); return opts.resume(); }
    return opts.position();
  });
  const objects = opts.lines
    ? [{ ...ACCOUNT, groupSubforms: [{ childObject: 'crm_line', relationshipField: 'account', columns: [{ name: 'qty', label: 'Qty', type: 'number' }] }] }]
    : [ACCOUNT];
  render(<FlowRunner state={{ flowName: 'new_customer', runId: 'run_1', screen: SCREEN }} authFetch={authFetch} baseUrl=""
    dataSource={ds} objects={objects as any} onClose={vi.fn()} onComplete={vi.fn()} />);
  return { ds, resumes, authFetch };
}
const saveButton = () => screen.queryByRole('button', { name: 'Save & Continue' }) as HTMLButtonElement | null;
async function ready() {
  await waitFor(() => expect(saveButton()).toBeEnabled(), { timeout: 5000 });
  await waitFor(() => expect(screen.getByDisplayValue('Acme')).toBeInTheDocument());
}
beforeEach(() => vi.clearAllMocks());

const report = (label: string, d: Record<string, unknown>) => process.stdout.write(`MEASURED ${label} ${JSON.stringify(d)}\n`);

describe('measure', () => {
  const answers: Array<[string, () => Promise<Response>, () => Promise<Response>]> = [
    ['503, position read 503', async () => refused(), async () => refused()],
    ['503, run still on this screen', async () => refused(), async () => json(200, { success: true, data: { runId: 'run_1', screen: SCREEN } })],
    ['network drop, position read drops', async () => { throw new Error('Failed to fetch'); }, async () => { throw new Error('Failed to fetch'); }],
    ['control 404', async () => json(404, { success: false, error: { code: 'NOT_FOUND', message: 'gone' } }), async () => refused()],
  ];
  for (const lines of [false, true]) for (const [label, resume, position] of answers) {
    it(`${lines ? 'with lines' : 'flat'}: ${label}`, async () => {
      const { ds, resumes } = mount({ resume, position, lines });
      await ready();
      const user = userEvent.setup();
      await user.click(saveButton()!);
      await waitFor(() => expect(resumes).toHaveLength(1));
      await screen.findByRole('alert');
      await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
      const offered = saveButton() !== null && !saveButton()!.disabled;
      const writes = () => ds.create.mock.calls.length + ds.batchTransaction.mock.calls.length;
      const first = writes();
      if (offered) { await user.click(saveButton()!); await act(async () => { await new Promise((r) => setTimeout(r, 300)); }); }
      report(`${lines ? 'lines' : 'flat'} | ${label}`, { offered, first, after: writes(), resumes, saved: [...ds.create.mock.calls.map((c: any) => c[1]), ...ds.batchTransaction.mock.calls.map((c: any) => c[0])] });
    }, 20000);
  }

  for (const lines of [false, true]) it(`in flight, lines=${lines}`, async () => {
    const { ds, resumes } = mount({ resume: () => new Promise(() => {}), position: async () => refused(), lines });
    await ready();
    const user = userEvent.setup();
    await user.click(saveButton()!);
    await waitFor(() => expect(resumes).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    const b = screen.queryAllByRole('button').map((x) => `${x.textContent}${(x as HTMLButtonElement).disabled ? ' (disabled)' : ''}`);
    const live = saveButton() && !saveButton()!.disabled;
    if (live) { await user.click(saveButton()!); await act(async () => { await new Promise((r) => setTimeout(r, 300)); }); }
    report(`in flight lines=${lines}`, { buttons: b, live, writes: ds.create.mock.calls.length + ds.batchTransaction.mock.calls.length, resumes });
  }, 20000);
});
