// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — two lines of the 19.1.0 release QA on the action panel:
 *
 * - the flow picker of a Flow action offered every flow, also the ones the
 *   server refuses every person who presses the button (an elevated flow that
 *   runs on its own trigger);
 * - "More fields" drew the platform's `overrides` declaration as a block of raw
 *   inputs, on an action that overrides nothing too.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => {
  const held: { rows: Record<string, unknown[]> } = { rows: {} };
  const metadataClient = {
    get: vi.fn(async () => undefined),
    list: vi.fn(async (type: string) => held.rows[type] ?? []),
    withPreviewDrafts() { return this; },
  };
  return { held, metadataClient };
});
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));

import { ActionDefaultInspector } from './ActionDefaultInspector';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const FLOWS: Row[] = [
  { name: 'close_wizard', label: 'Close wizard', type: 'screen', runAs: 'system' },
  { name: 'nightly_sync', label: 'Nightly sync', type: 'schedule', runAs: 'system' },
  { name: 'on_deal_won', label: 'On deal won', type: 'record_change', runAs: 'system' },
  { name: 'recalculate', label: 'Recalculate', type: 'autolaunched', runAs: 'user' },
  { name: 'rebuild_index', label: 'Rebuild index', type: 'autolaunched', runAs: 'system' },
];

beforeEach(() => { state.held.rows = { flow: FLOWS }; });
afterEach(cleanup);

function mount(draft: Row, serverSchema?: Row) {
  const onPatch = vi.fn();
  render(
    <ActionDefaultInspector
      type="action"
      name={String(draft.name)}
      locale={'en-US' as never}
      readOnly={false}
      draft={draft}
      onPatch={onPatch}
      serverSchema={serverSchema as never}
    />,
  );
  return onPatch;
}

async function openFlowPicker(): Promise<string[]> {
  const trigger = await screen.findByRole('combobox', { name: /^Flow/ });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
  return screen.getAllByRole('option').map((o) => o.textContent ?? '');
}

describe('the flow a Flow action runs', () => {
  it('offers the flows a person may start, and none the server refuses everybody', async () => {
    mount({ name: 'run_it', label: 'Run it', type: 'flow' });
    expect(await openFlowPicker()).toEqual(['Close wizard (close_wizard)', 'Recalculate (recalculate)']);
  });

  it('keeps the stored flow under its own name when nobody may start it, and never calls it missing', async () => {
    mount({ name: 'run_it', label: 'Run it', type: 'flow', target: 'nightly_sync' });
    expect(await openFlowPicker()).toEqual([
      'Close wizard (close_wizard)', 'Nightly sync (nightly_sync)', 'Recalculate (recalculate)',
    ]);
    expect(screen.queryByText(/not found/)).toBeNull();
  });
});

describe('"More fields" on an action', () => {
  const SCHEMA: Row = {
    type: 'object',
    properties: {
      timeout: { type: 'number', title: 'Timeout' },
      overrides: {
        type: 'object',
        description: 'Override declaration',
        properties: { package: { type: 'string' }, basedOn: { type: 'string' } },
      },
    },
  };

  it('leaves out the declaration the platform writes, and keeps the author\'s own keys', () => {
    mount({ name: 'run_it', label: 'Run it', type: 'url' }, SCHEMA);
    expect(screen.getByText('Timeout')).toBeInTheDocument();
    expect(screen.queryByText(/Override declaration/)).toBeNull();
    expect(screen.queryByText(/^Overrides$/)).toBeNull();
  });

  it('keeps a stored declaration when another field is edited', () => {
    const overrides = { package: 'com.acme.base', basedOn: '1.2.0' };
    const onPatch = mount({ name: 'run_it', label: 'Run it', type: 'url', overrides }, SCHEMA);
    const timeout = document.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.change(timeout, { target: { value: '500' } });
    fireEvent.blur(timeout);
    expect(onPatch).toHaveBeenCalled();
    expect(onPatch.mock.calls.at(-1)?.[0]).toMatchObject({ timeout: 500, overrides });
  });
});
