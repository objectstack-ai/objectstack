/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `resizable` renderer hands its panel sizes to react-resizable-panels as
 * PERCENT strings.
 *
 * `ResizablePanel.defaultSize` / `minSize` / `maxSize` are authored as
 * percentages of the group (0-100). v4 reads a bare NUMBER as pixels: a split
 * adding up to 100 only looked right because the library scales the panels
 * against each other, while a `defaultSize: 30` panel beside an unsized one
 * opened about 30 px wide and a `minSize: 20` floor was 20 px.
 *
 * Pinned on the props the renderer hands each panel (happy-dom measures the
 * group at 0 px, so v4 lays every panel out as an even split and the resolved
 * size cannot be read here; it is verified in a browser):
 *  - a number becomes `${n}%` for all three size props;
 *  - a string that already carries its unit passes through unchanged;
 *  - an unset size stays unset (the library's even split applies);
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

import '../resizable';

afterEach(() => {
  cleanup();
  panelProps.length = 0;
});

function renderResizable(panels: Array<Record<string, unknown>>) {
  const Resizable = ComponentRegistry.get('resizable')!;
  const schema = { type: 'resizable', direction: 'horizontal', panels };
  render(<Resizable schema={schema} />);
  // The last render's props, one per panel.
  return { schema, props: panelProps.slice(-panels.length) };
}

describe('resizable renderer — authored sizes are percentages (react-resizable-panels v4)', () => {
  it('opens a defaultSize: 40 pane at 40 % of its group, not 40 px', () => {
    const { props } = renderResizable([
      { defaultSize: 40, minSize: 20, maxSize: 70, content: [] },
      { defaultSize: 60, content: [] },
    ]);

    expect(props[0]).toMatchObject({ defaultSize: '40%', minSize: '20%', maxSize: '70%' });
    expect(props[1]).toMatchObject({ defaultSize: '60%' });
    for (const p of props) {
      for (const key of ['defaultSize', 'minSize', 'maxSize']) {
        expect(typeof p[key], key).not.toBe('number');
      }
    }
  });

  it('passes a size that already carries its unit through unchanged', () => {
    const { props } = renderResizable([
      { defaultSize: '240px', minSize: '30%', content: [] },
      { content: [] },
    ]);

    expect(props[0]).toMatchObject({ defaultSize: '240px', minSize: '30%' });
  });

  it('leaves an unset size unset', () => {
    const { props } = renderResizable([{ content: [] }, { content: [] }]);

    expect(props[0].defaultSize).toBeUndefined();
    expect(props[0].minSize).toBeUndefined();
    expect(props[0].maxSize).toBeUndefined();
  });

  it('keeps the stored schema value a number', () => {
    const { schema } = renderResizable([{ defaultSize: 40, content: [] }, { defaultSize: 60, content: [] }]);

    expect(schema.panels[0].defaultSize).toBe(40);
  });
});
