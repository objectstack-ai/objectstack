/**
 * Flow Runs — a completed run that went on past failed steps says so, in the
 * list and in the open run (objectstack#45767). jsdom; the client is stubbed.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { ADAPTER } = vi.hoisted(() => {
  const run = (id: string, failed?: number) => ({
    id, flowName: 'nightly', status: 'completed', startedAt: '2026-12-26T04:00:00.000Z', durationMs: 5, steps: [],
    ...(failed === undefined ? {} : { summary: { failed } }),
  });
  const runs = [run('run_partly_0001', 2), run('run_clean_00002', 0), run('run_older_00003')];
  // One client for every render: the page loads again whenever it changes.
  const client = {
    meta: { getItems: async (type: string) => (type === 'flow' ? [{ name: 'nightly', label: 'Nightly', variables: [] }] : []) },
    automation: { listRuns: async () => ({ runs }), getRun: async (_flow: string, id: string) => runs.find((r) => r.id === id) },
  };
  return { ADAPTER: { getClient: () => client } };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
  useMetadata: () => ({ objects: [] }),
}));

import { FlowRunsPage } from './FlowRunsPage';

afterEach(cleanup);

describe('Flow Runs — a completed run with failed steps', () => {
  it('counts them in the list and in the open run; a run with none, or with no count, reads `completed`', async () => {
    render(<FlowRunsPage />);
    const partly = await screen.findByText(/^run_partly/);
    const statusOf = (cell: HTMLElement) => within(cell.closest('tr')!).getByText(/^completed/);

    expect(statusOf(partly)).toHaveTextContent('completed, failed steps: 2');
    expect(statusOf(partly).className).not.toContain('emerald');
    for (const name of [/^run_clean/, /^run_older/]) {
      expect(statusOf(screen.getByText(name))).toHaveTextContent(/^completed$/);
      expect(statusOf(screen.getByText(name)).className).toContain('emerald');
    }

    await userEvent.setup().click(partly);
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText('completed, failed steps: 2')).toBeVisible(),
    );
  });
});
