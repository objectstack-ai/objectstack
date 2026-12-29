/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The location stored-value rule judges with the spec's schema, which loads on
 * first need (objectstack#40029). A submit made BEFORE that load lands must not
 * pass: react-hook-form awaits the rule, so the form writes nothing until the
 * value has been judged, and then writes only a value the schema accepts.
 *
 * The schema module is held behind a gate in a fresh module graph, so "not
 * loaded yet" is a state this test controls rather than a race.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import React from 'react';
import * as actualSchemas from '../../fields/src/specDataValueSchemas';
// Paid at collection, not inside a clocked test body (check:test-source-alias);
// each test still takes a fresh copy through `vi.resetModules()` + `import()`.
import '@object-ui/fields';
import './ObjectForm';

const WRAPPER = '../../fields/src/specDataValueSchemas';

const siteSchema = {
  name: 'site',
  fields: {
    title: { type: 'text', label: 'Title' },
    place: { type: 'location', label: 'Place' },
  },
};

const makeDS = (stored: Record<string, unknown>) => ({
  getObjectSchema: vi.fn().mockResolvedValue(siteSchema),
  findOne: vi.fn().mockResolvedValue({ id: 'r1', title: 'HQ', ...stored }),
  create: vi.fn(async (_o: string, d: any) => ({ id: 'r2', ...d })),
  update: vi.fn(async (_o: string, _id: string, d: any) => ({ id: 'r1', ...d })),
});

async function gatedForm(place: unknown) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  vi.resetModules();
  vi.doMock(WRAPPER, async () => {
    await gate;
    return actualSchemas;
  });
  const { registerAllFields } = await import('@object-ui/fields');
  registerAllFields();
  const { ObjectForm } = await import('./ObjectForm');
  const ds = makeDS({ place });
  const { container } = render(
    <ObjectForm
      schema={{ type: 'object-form', objectName: 'site', mode: 'edit', recordId: 'r1' } as any}
      dataSource={ds as any}
    />,
  );
  const input = await waitFor(() => {
    const el = container.querySelector('input[name="place"]') as HTMLInputElement | null;
    if (!el) throw new Error('place not ready');
    return el;
  });
  return { ds, container, input, open };
}

async function ticks(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); });
}

afterEach(() => {
  cleanup();
  vi.doUnmock(WRAPPER);
  vi.resetModules();
});

describe('a submit before the location schema has loaded (objectstack#40029)', () => {
  it('writes nothing until the value is judged, then refuses an out-of-range stored value', async () => {
    const { ds, container, input, open } = await gatedForm({ lat: 999, lng: 999 });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await ticks();
    expect(ds.update).not.toHaveBeenCalled();
    open();
    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    await ticks();
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('writes nothing until the value is judged, then saves a legal stored value', async () => {
    const { ds, container, open } = await gatedForm({ lat: 30.2741, lng: 120.1551 });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await ticks();
    expect(ds.update).not.toHaveBeenCalled();
    open();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toMatchObject({ place: { lat: 30.2741, lng: 120.1551 } });
  });
});
