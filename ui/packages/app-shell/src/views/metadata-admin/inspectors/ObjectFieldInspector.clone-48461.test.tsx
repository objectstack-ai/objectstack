// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48461 — the field inspector's "Copy with record" switch
 * (`clone`). On is the default and is stored as no key; off writes
 * `clone: false`, which keeps the value out of every copy of a record.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import { ObjectFieldInspector } from './ObjectFieldInspector';

afterEach(cleanup);

function renderField(fields: Record<string, Record<string, unknown>>, selectedId: string) {
  const onPatch = vi.fn();
  render(
    <ObjectFieldInspector
      type="object"
      name="probe_widget"
      draft={{ name: 'probe_widget', fields }}
      selection={{ kind: 'field', id: selectedId }}
      onPatch={onPatch}
      onClearSelection={vi.fn()}
      onSelectionChange={vi.fn()}
      readOnly={false}
      locale={'en-US'}
    />,
  );
  const savedField = () =>
    (onPatch.mock.calls.at(-1)![0].fields as Record<string, Record<string, unknown>>)[selectedId];
  return { onPatch, savedField };
}

const box = () => screen.getByRole('checkbox', { name: 'Copy with record' }) as HTMLInputElement;

describe('ObjectFieldInspector · Copy with record (#48461)', () => {
  it('is on by default, a required field included; turning it off writes clone: false', () => {
    const { savedField } = renderField({ reason: { type: 'text', label: 'Reason', required: true } }, 'reason');
    expect(box().checked).toBe(true);
    expect(box().disabled).toBe(false);
    fireEvent.click(box());
    expect(savedField()).toMatchObject({ clone: false });
  });

  it('turning it back on removes the key rather than writing true', () => {
    const { savedField } = renderField({ reason: { type: 'text', label: 'Reason', clone: false } }, 'reason');
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    expect(savedField()).not.toHaveProperty('clone');
  });
});
