/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#3529 — the PRESENTATION half. A better error object is worth nothing
 * if the panel still shows the operator a number, so the distinction is pinned
 * where they actually read it.
 *
 * The `t` mock returns each call site's `defaultValue`, which the i18n
 * call-site gate (objectui#3810) holds byte-equal to the `en` pack value — so
 * asserting on these strings is asserting on what ships.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Partial mock: only `useObjectTranslation` is replaced. `@object-ui/components`
// (Sheet -> dialog -> close-label) reaches for `createSafeTranslation` from this
// same module, so a wholesale mock fails the suite at import time.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (_k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? _k,
  }),
  useDisplayLocale: () => 'en',
}));

// The directory the changed-since dialog names its actors from.
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  useAdapter: () => ({ find: async () => [{ id: 'u_peer', name: 'Peer Person' }] }),
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
  },
}));

import { CommitTimeline } from '../CommitTimeline';

afterEach(() => {
  vi.restoreAllMocks();
  toastError.mockReset();
  toastSuccess.mockReset();
});

const OUTAGE_ENVELOPE = {
  success: false,
  error: { code: 'SERVICE_UNAVAILABLE', message: 'Internal server error', httpStatus: 503 },
};

function mockCommitsResponse(status: number, body: unknown | null) {
  global.fetch = vi.fn(async () => ({
    headers: new Headers(), ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === null) throw new SyntaxError('not JSON');
      return body;
    },
  })) as unknown as typeof fetch;
}

function renderTimeline() {
  return render(<CommitTimeline open onOpenChange={() => {}} packageId="com.x" />);
}

describe('CommitTimeline — a 503 reads as a retryable outage, not a number', () => {
  it('shows the unreachable copy for the real outage envelope', async () => {
    mockCommitsResponse(503, OUTAGE_ENVELOPE);

    renderTimeline();

    const box = await screen.findByTestId('commit-history-error');
    expect(box).toHaveTextContent(
      'Commit store temporarily unreachable — this read did not happen, so no history is shown. Retry in a moment.',
    );
  });

  it('never shows the operator the bare status code, nor the withheld prose', async () => {
    mockCommitsResponse(503, OUTAGE_ENVELOPE);

    renderTimeline();

    const box = await screen.findByTestId('commit-history-error');
    expect(box.textContent).not.toContain('commits HTTP 503');
    expect(box.textContent).not.toContain('503');
    // The producer's withheld sentence must not be what the operator reads.
    expect(box.textContent).not.toContain('Internal server error');
  });

  it('a BARE 503 still produces the retryable presentation (status alone)', async () => {
    mockCommitsResponse(503, null);

    renderTimeline();

    const box = await screen.findByTestId('commit-history-error');
    expect(box).toHaveTextContent(
      'Commit store temporarily unreachable — this read did not happen, so no history is shown. Retry in a moment.',
    );
  });
});

describe('CommitTimeline — 404 and 500 keep their own presentation', () => {
  it('a 404 does not claim the store is unreachable', async () => {
    mockCommitsResponse(404, {
      success: false,
      error: { code: 'NOT_FOUND', message: 'Package not found', httpStatus: 404 },
    });

    renderTimeline();

    const box = await screen.findByTestId('commit-history-error');
    expect(box).toHaveTextContent('Could not load history: Package not found');
    expect(box.textContent).not.toContain('unreachable');
  });

  it('a 500 does not claim the store is unreachable either', async () => {
    mockCommitsResponse(500, null);

    renderTimeline();

    const box = await screen.findByTestId('commit-history-error');
    expect(box).toHaveTextContent('Could not load history: commits HTTP 500');
    expect(box.textContent).not.toContain('unreachable');
  });

  it('the three classes render three different sentences', async () => {
    const rendered: string[] = [];
    for (const [status, body] of [
      [404, null],
      [500, null],
      [503, null],
    ] as const) {
      mockCommitsResponse(status, body);
      const view = renderTimeline();
      const box = await screen.findByTestId('commit-history-error');
      rendered.push(box.textContent ?? '');
      view.unmount();
    }
    expect(new Set(rendered).size).toBe(3);
  });
});

describe('CommitTimeline — fail-loud: an error is never an empty history', () => {
  it.each([
    ['503', 503],
    ['404', 404],
    ['500', 500],
  ])('%s never renders the "no history yet" copy', async (_label, status) => {
    mockCommitsResponse(status, null);

    renderTimeline();

    await screen.findByTestId('commit-history-error');
    expect(screen.queryByText('No history yet for this app.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('commit-row')).not.toBeInTheDocument();
  });

  it('an empty history from a SUCCESSFUL read still reads as empty', async () => {
    mockCommitsResponse(200, { commits: [] });

    renderTimeline();

    await waitFor(() =>
      expect(screen.getByText('No history yet for this app.')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('commit-history-error')).not.toBeInTheDocument();
  });
});

describe('CommitTimeline — a revert of a commit changed since asks first (ADR-0067 D3)', () => {
  const finding = (name: string) => ({ type: 'dashboard', name, change: 'edited', by: 'u_peer', at: '2026-12-24T03:00:00.000Z', describe: 'x' });
  const refusal = (...names: string[]) => ({
    status: 409,
    body: {
      success: false,
      error: {
        code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', message: 'not reverted', httpStatus: 409,
        details: { commitId: 'c1', findings: names.map(finding), findingSet: `set:${names.join()}`, confirmWith: 'laterEdits' },
      },
    },
  });
  const ran = (data: Record<string, unknown>) => ({ status: 200, body: { success: true, data: { reverted: [], failed: [], ...data } } });

  /** One apply commit of `itemCount` items; each revert call takes the next answer. Returns the calls made. */
  function mockApi(itemCount: number, answers: Array<{ status: number; body: unknown }>) {
    const calls = { reads: 0, reverts: [] as unknown[] };
    global.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const revert = init?.method === 'POST';
      if (revert) calls.reverts.push(JSON.parse(String(init?.body)));
      else calls.reads += 1;
      const answer = revert ? answers[calls.reverts.length - 1]! : { status: 200, body: { commits: [{ id: 'c1', operation: 'apply', itemCount }] } };
      return { headers: new Headers(), ok: answer.status < 300, status: answer.status, json: async () => answer.body };
    }) as unknown as typeof fetch;
    return calls;
  }
  const clickRevert = async () => fireEvent.click(await screen.findByTestId('commit-revert'));

  it('names what was changed, who and when, and reverts the rest when the later edits are kept', async () => {
    const calls = mockApi(2, [refusal('sales'), ran({ success: true, revertedCount: 1, kept: [{}] })]);
    const onReverted = vi.fn();
    render(<CommitTimeline open onOpenChange={() => {}} packageId="com.x" onReverted={onReverted} />);

    await clickRevert();
    const item = await screen.findByTestId('commit-changed-item');
    expect(item).toHaveTextContent('dashboard/sales');
    expect(item).toHaveTextContent('Edited');
    await waitFor(() => expect(item).toHaveTextContent('Peer Person'));
    expect(item).toHaveTextContent('2026');
    expect(toastError).not.toHaveBeenCalled();
    expect(calls.reads).toBe(1);

    fireEvent.click(screen.getByTestId('commit-changed-keep'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Reverted — the later edits were kept.'));
    expect(calls.reverts).toEqual([{}, { laterEdits: 'keep', findingSet: 'set:sales' }]);
    await waitFor(() => expect(calls.reads).toBe(2));
    expect(onReverted).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('commit-changed-since')).not.toBeInTheDocument();
  });

  it('offers only "revert everything" and cancel when every item was changed since', async () => {
    const calls = mockApi(1, [refusal('sales'), ran({ success: true, revertedCount: 1, replaced: [{}] })]);
    renderTimeline();

    await clickRevert();
    await screen.findByTestId('commit-changed-since');
    expect(screen.queryByTestId('commit-changed-keep')).not.toBeInTheDocument();
    expect(screen.getByTestId('commit-changed-cancel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('commit-changed-replace'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Reverted — the change has been undone.'));
    expect(calls.reverts[1]).toEqual({ laterEdits: 'replace', findingSet: 'set:sales' });
  });

  it('cancel sends nothing more; a choice made for an older state shows the items as they stand now', async () => {
    const calls = mockApi(3, [refusal('sales'), refusal('sales', 'costs')]);
    renderTimeline();

    await clickRevert();
    fireEvent.click(await screen.findByTestId('commit-changed-keep'));
    await waitFor(() => expect(screen.getAllByTestId('commit-changed-item')).toHaveLength(2));
    fireEvent.click(screen.getByTestId('commit-changed-cancel'));
    await waitFor(() => expect(screen.queryByTestId('commit-changed-since')).not.toBeInTheDocument());
    expect(calls.reverts).toHaveLength(2);
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('a revert that could not revert every item says what happened, never "HTTP 200", and reads the list again', async () => {
    const calls = mockApi(2, [ran({ success: false, revertedCount: 1, failed: [{ type: 'dashboard', name: 'sales', error: 'Version 3 not found' }] })]);
    const onReverted = vi.fn();
    render(<CommitTimeline open onOpenChange={() => {}} packageId="com.x" onReverted={onReverted} />);

    await clickRevert();
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    const said = String(toastError.mock.calls[0]![0]);
    expect(said).toContain('The revert is incomplete.');
    expect(said).toContain('dashboard/sales: Version 3 not found');
    expect(said).not.toContain('HTTP 200');
    await waitFor(() => expect(calls.reads).toBe(2));
    expect(onReverted).toHaveBeenCalledTimes(1);
  });
});

describe('CommitTimeline — a row names people and changes, not ids (objectstack#46635)', () => {
  const commit = (over: Record<string, unknown>) => ({ id: 'cmt_a1', operation: 'apply', message: 'Add a field', itemCount: 1, ...over });

  it('shows who made the change by name, and keeps the id where the directory has none', async () => {
    mockCommitsResponse(200, [commit({ actor: 'u_peer' }), commit({ id: 'cmt_b2', actor: 'u_gone' })]);
    renderTimeline();
    await waitFor(() => expect(screen.getByText('· Peer Person')).toHaveAttribute('title', 'u_peer'));
    expect(screen.queryByText(/u_peer/)).toBeNull();
    expect(screen.getByText('· u_gone')).toBeInTheDocument();
  });

  it('a revert named after a commit id reads in words; one named after a message keeps it', async () => {
    mockCommitsResponse(200, [
      commit({ id: 'cmt_c3', operation: 'revert', message: 'Revert: cmt_a1' }),
      commit({ id: 'cmt_d4', operation: 'revert', message: 'Revert: Add a field' }),
    ]);
    renderTimeline();
    expect(await screen.findByText('Reverted a change')).toBeInTheDocument();
    expect(screen.getByText('Revert: Add a field')).toBeInTheDocument();
    expect(screen.queryByText(/cmt_/)).toBeNull();
  });
});
