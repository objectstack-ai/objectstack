// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40519 — AI Tool → New, on the real page with a stubbed client.
 *
 * A tool record is refused without a `binding` (ADR-0109 amendment A4), but
 * `ToolSchema` declares the key optional (the requirement is a cross-key rule),
 * so the required-fields default left the Binding row off the create form and
 * no tool could be saved. The tool type's create fields name `parameters` and
 * `binding`, so both widgets are on screen before the first save.
 *
 *  - the create form draws the Parameters and Binding widgets, and the binding
 *    picker reads the package's actions and flows;
 *  - a key the create fields do not name (`outputSchema`) still waits for the
 *    edit form — the CONTROL that makes the first case attributable to the list.
 */

import '@testing-library/jest-dom/vitest';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toolForm } from '@objectstack/spec/ai';

const mockClient = {
  list: vi.fn(async (_type: string, _opts?: unknown) => [] as unknown[]),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (): Promise<unknown> => null),
};

/** The tool's served schema, as far as the form reads it: `binding` is NOT required. */
const SCHEMA = {
  type: 'object',
  required: ['name', 'label', 'description', 'parameters'],
  properties: {
    name: { type: 'string' },
    label: { type: 'string' },
    description: { type: 'string' },
    objectName: { type: 'string' },
    parameters: { type: 'object', additionalProperties: {} },
    outputSchema: { type: 'object', additionalProperties: {} },
    binding: { oneOf: [{ type: 'object' }, { type: 'object' }] },
  },
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [
        {
          type: 'tool',
          name: 'tool',
          label: 'AI Tool',
          allowEnvironmentOverlay: false,
          allowRuntimeCreate: true,
          schema: SCHEMA,
          form: toolForm,
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';

registerDefaultMetadataSchemas();

function openNewTool() {
  render(
    <MemoryRouter initialEntries={['/metadata/tool/new']}>
      <MetadataResourceEditPage type="tool" name="" createMode />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('New AI Tool asks for parameters and a binding before the first save (objectstack#40519)', () => {
  it('the create form draws the Parameters and Binding widgets, and the binding picker reads the catalog', async () => {
    openNewTool();
    expect(await screen.findByTestId('tool-parameters')).toBeInTheDocument();
    expect(await screen.findByTestId('tool-binding')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Binding/ })).toBe(screen.getByTestId('tool-binding'));
    expect(screen.getByRole('group', { name: /Parameters/ })).toBe(screen.getByTestId('tool-parameters'));
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('action', expect.anything()));
    expect(mockClient.list).toHaveBeenCalledWith('flow', expect.anything());
  });

  it('CONTROL — a key the create fields do not name waits for the edit form', async () => {
    openNewTool();
    // `parameters` is schema-required, so this row is drawn with or without the list.
    await screen.findByTestId('tool-parameters');
    expect(screen.queryByText('Output Schema')).toBeNull();
  });
});
