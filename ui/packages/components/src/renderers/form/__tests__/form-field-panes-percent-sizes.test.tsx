/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `FormSchema.fieldPanes` sizes reach react-resizable-panels as explicit
 * PERCENT strings.
 *
 * `FormFieldPane.defaultSize` / `minSize` are authored as percentages of the
 * group. v4 reads a bare NUMBER as pixels, so the renderer hands `${n}%`.
 *
 * Pinned on the props handed each panel (happy-dom measures the group at 0 px,
 * so the resolved geometry is verified in a browser, not here):
 *  - `defaultSize: 40` / `60` become `'40%'` / `'60%'`; an authored `minSize`
 *    becomes `${n}%`; an unset one takes the `'20%'` floor;
 *  - a string that already carries its unit passes through unchanged;
 *  - the stored schema keeps the number.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { render, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';

const panelProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('../../../custom/resizable', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../custom/resizable')>();
  const Real = actual.ResizablePanel as React.ComponentType<Record<string, unknown>>;
  function RecordingPanel(props: Record<string, unknown>) {
    panelProps.push(props);
    return React.createElement(Real, props);
  }
  return { ...actual, ResizablePanel: RecordingPanel };
});

// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/react-runtime';
// Registers the renderers at module scope (object-ui/no-dynamic-import-in-test-hook).
import '../../../renderers';

afterEach(() => {
  cleanup();
  panelProps.length = 0;
});

const FIELDS = [
  { name: 'subject', label: 'Subject', type: 'input' },
  { name: 'status', label: 'Status', type: 'input' },
];

function renderSplitForm(fieldPanes: Array<Record<string, unknown>>) {
  const Form = ComponentRegistry.get('form')!;
  const schema = { type: 'form', mode: 'create', showCancel: false, fields: FIELDS, fieldPanes };
  render(<Form schema={schema} />);
  return { schema, props: panelProps.slice(-fieldPanes.length) };
}

describe('FormSchema.fieldPanes — pane sizes are percentages (react-resizable-panels v4)', () => {
  it('opens a defaultSize: 40 pane at 40 % of its group, not 40 px', () => {
    const { props } = renderSplitForm([
      { key: 'primary', fields: ['subject'], defaultSize: 40, minSize: 25 },
      { key: 'secondary', fields: ['status'], defaultSize: 60 },
    ]);

    expect(props[0]).toMatchObject({ defaultSize: '40%', minSize: '25%' });
    expect(props[1]).toMatchObject({ defaultSize: '60%', minSize: '20%' });
  });

  it('passes a size that already carries its unit through unchanged', () => {
    const { props } = renderSplitForm([
      { key: 'primary', fields: ['subject'], defaultSize: '240px' },
      { key: 'secondary', fields: ['status'] },
    ]);

    expect(props[0]).toMatchObject({ defaultSize: '240px', minSize: '20%' });
    expect(props[1].defaultSize).toBeUndefined();
  });

  it('keeps the stored schema value a number', () => {
    const { schema } = renderSplitForm([
      { key: 'primary', fields: ['subject'], defaultSize: 40 },
      { key: 'secondary', fields: ['status'], defaultSize: 60 },
    ]);

    expect(schema.fieldPanes[0].defaultSize).toBe(40);
  });
});
