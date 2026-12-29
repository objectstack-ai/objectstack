/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45389 — a host that provides `FormLiveValuesContext` gets every
 * value the form below it holds: what it opens with, then each change, whatever
 * control made it. A form nested in that form reports to nobody.
 */
import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { FormLiveValuesContext } from '../live-values-context';
// The renderers barrel holds a dynamic import of this one: load it here, outside a test's clock.
import '@object-ui/react-runtime';
import '../../../renderers';

/** A control with no named input, as a lookup is. */
function PickProbe({ onChange }: { onChange: (value: unknown) => void }) {
  return <button type="button" onClick={() => onChange('c2')}>pick</button>;
}
const nested = {
  type: 'form', showSubmit: false, showCancel: false, defaultValues: { inner: 'x' }, fields: [{ name: 'inner', label: 'Inner', type: 'input' }],
};
const NestedForm = () => React.createElement(ComponentRegistry.get('form')!, { schema: nested });
ComponentRegistry.register('field:pick-probe', PickProbe, { namespace: 'test' });
ComponentRegistry.register('field:nested-form', NestedForm, { namespace: 'test' });

const schema = {
  type: 'form', showSubmit: false, showCancel: false,
  defaultValues: { name: 'Order 1', customer: 'c1' },
  fields: [
    { name: 'name', label: 'Name', type: 'input' },
    { name: 'customer', label: 'Customer', type: 'field:pick-probe' },
    { name: 'sub', label: 'Sub', type: 'field:nested-form' },
  ],
};

describe('a form hands its live values to the host that asks (objectstack#45389)', () => {
  it('reports the opening values and each change, typed or picked, and nothing for a nested form', async () => {
    const Form = ComponentRegistry.get('form')!;
    const sink = vi.fn();
    render(<FormLiveValuesContext.Provider value={sink}><Form schema={schema} /></FormLiveValuesContext.Provider>);
    expect(sink.mock.lastCall?.[0]).toMatchObject({ name: 'Order 1', customer: 'c1' });

    await act(async () => { fireEvent.click(screen.getByText('pick')); });
    await waitFor(() => expect(sink.mock.lastCall?.[0]).toMatchObject({ name: 'Order 1', customer: 'c2' }));

    const reports = sink.mock.calls.length;
    await act(async () => { fireEvent.change(screen.getByLabelText('Inner'), { target: { value: 'y' } }); });
    expect(sink.mock.calls.length).toBe(reports);

    await act(async () => { fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Order 2' } }); });
    expect(sink.mock.lastCall?.[0]).toMatchObject({ name: 'Order 2', customer: 'c2' });
    expect(sink.mock.calls.every(([values]) => !('inner' in values))).toBe(true);
  });
});
