// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635 — the action page offered keys that only an action with an
 * exported handler function may hold. Any one of them, filled in for an action
 * made in Studio, is refused by the server. They are drawn on an action that
 * holds them, and two boxes of the page are named by their visible labels.
 */

import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ActionSchema } from '@objectstack/spec/ui';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';

const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]), withPreviewDrafts() { return this; } },
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));

import { ActionDefaultInspector } from './ActionDefaultInspector';

afterEach(cleanup);

const HANDLER_KEYS = ['handler', 'capabilities', 'timeoutMs', 'memoryMb'];
const SCHEMA = {
  type: 'object',
  properties: {
    order: { type: 'string', description: 'help of order' },
    handler: { type: 'string', description: 'help of handler' },
    capabilities: { type: 'array', items: { type: 'string' }, description: 'help of capabilities' },
    timeoutMs: { type: 'number', description: 'help of timeoutMs' },
    memoryMb: { type: 'number', description: 'help of memoryMb' },
    handlerReads: { type: 'object', additionalProperties: { type: 'string' }, description: 'help of handlerReads' },
  },
};
const STORED = {
  name: 'invoice_stamp',
  label: 'Stamp',
  objectName: 'invoice',
  locations: ['record_page'],
  component: 'action:menu',
  type: 'script',
  body: { language: 'js', source: 'return { ok: true };' },
};

function mount(held: Record<string, unknown> = {}) {
  function Host() {
    const [draft, setDraft] = useState<Record<string, unknown>>({ ...STORED, ...held });
    return (
      <ActionDefaultInspector
        type="action"
        name="invoice_stamp"
        locale={'en-US' as never}
        readOnly={false}
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        serverSchema={SCHEMA as never}
      />
    );
  }
  render(<Host />);
}

describe('ActionDefaultInspector — keys of a handler function (objectstack#46635)', () => {
  it('the spec refuses each of them on an action with no handler function', () => {
    expect(ActionSchema.safeParse(STORED).success).toBe(true);
    for (const held of [{ capabilities: ['api.read'] }, { timeoutMs: 500 }, { memoryMb: 32 }]) {
      expect(ActionSchema.safeParse({ ...STORED, ...held }).success, Object.keys(held)[0]).toBe(false);
    }
  });

  it('does not offer them, and keeps the other fields', () => {
    mount();
    expect(screen.getByText('help of order')).toBeInTheDocument();
    for (const key of HANDLER_KEYS) expect(screen.queryByText(`help of ${key}`), key).toBeNull();
  });

  it('keeps handlerReads, which a hand-written body may declare', () => {
    const declared = { handlerReads: { last_count: 'answers yes or no only' } };
    expect(ActionSchema.safeParse({ ...STORED, ...declared }).success).toBe(true);
    mount();
    expect(screen.getByText('help of handlerReads')).toBeInTheDocument();
  });

  it('draws the one an action holds, and keeps its row while the box is empty', () => {
    mount({ timeoutMs: 500 });
    expect(screen.getByText('help of timeoutMs')).toBeInTheDocument();
    expect(screen.queryByText('help of memoryMb')).toBeNull();

    const input = screen.getByDisplayValue('500');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(input.isConnected).toBe(true);
    fireEvent.change(input, { target: { value: '900' } });
    fireEvent.blur(input);
    expect(screen.getByDisplayValue('900')).toBeInTheDocument();
  });
});

describe('ActionDefaultInspector — boxes named by their labels (objectstack#46635)', () => {
  it('the script body and the AI description', () => {
    mount({ ai: { exposed: true, description: 'Stamps the invoice with the date and the person who did it.' } });
    expect(screen.getByRole('textbox', { name: 'Script body' })).toHaveValue('return { ok: true };');
    expect(screen.getByRole('textbox', { name: /^Tool description/ })).toHaveValue(
      'Stamps the invoice with the date and the person who did it.',
    );
  });
});
