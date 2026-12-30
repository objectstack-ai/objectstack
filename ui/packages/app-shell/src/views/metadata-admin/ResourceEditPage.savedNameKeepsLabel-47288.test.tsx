// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47288 — the metadata editor page tells the object's field
 * inspector which fields are saved, so relabelling a saved select field named
 * `status` (spelled like the placeholder of a new one) changes its label alone.
 *
 * The page and the field inspector are real; the canvas is a stub that emits
 * the selection, and the data reads are doubles.
 */

import '@testing-library/jest-dom/vitest';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const OBJECT = {
  name: 'leave_request',
  label: 'Leave request',
  fields: {
    title: { type: 'text', label: 'Title' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  },
};

const client = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: OBJECT, code: null, overlay: OBJECT, editable: true, deletable: true })),
  save: vi.fn(async () => ({})),
};

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'object', label: 'Object', domain: 'data', allowEnvironmentOverlay: true, allowRuntimeCreate: true }],
  }),
}));

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerBuiltinInspectors } from './inspectors';
import { registerMetadataPreview, getMetadataPreview, type MetadataSelection } from './preview-registry';

registerBuiltinInspectors();
const realPreview = getMetadataPreview('object');

/** Canvas stand-in: prints the field names, and selects `status` as a click on it does. */
function StubCanvas({ draft, onSelectionChange }: {
  draft: { fields?: Record<string, unknown> };
  onSelectionChange?: (next: MetadataSelection | null) => void;
}) {
  return (
    <button type="button" onClick={() => onSelectionChange?.({ kind: 'field', id: 'status', label: 'Status' })}>
      {`fields: ${Object.keys(draft.fields ?? {}).join(', ')}`}
    </button>
  );
}

afterEach(() => {
  cleanup();
  if (realPreview) registerMetadataPreview('object', realPreview);
});

describe('the metadata editor page keeps a saved field’s API name when its label changes (objectstack#47288)', () => {
  it('Status (status) becomes Approval status: the field is still `status`', async () => {
    registerMetadataPreview('object', StubCanvas as never);
    render(
      <MemoryRouter initialEntries={['/apps/setup/metadata/object/leave_request']}>
        <MetadataResourceEditPage type="object" name="leave_request" />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'fields: title, status' }));
    fireEvent.change(await screen.findByDisplayValue('Status'), { target: { value: 'Approval status' } });
    expect(await screen.findByDisplayValue('Approval status')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^fields:/ })).toHaveTextContent('fields: title, status');
  });
});
