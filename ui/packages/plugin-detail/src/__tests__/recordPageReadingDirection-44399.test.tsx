/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44399 — on a record page the side keys and the drag follow the
 * screen. In a right-to-left page the details column stands on the right, so
 * its edge widens it to the left, and the next record is on the left.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { DetailViewSchema } from '@object-ui/types';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: () => null,
}));

import { DetailView } from '../DetailView';
import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';
import { buildDefaultPageSchema } from '../synth/buildDefaultPageSchema';

afterEach(() => {
  cleanup();
  document.documentElement.style.direction = '';
});

describe('the edge of the details column (objectstack#44399)', () => {
  // Wide enough for the details to be pinned beside the tabs.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1400);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  function renderHandle(direction: 'ltr' | 'rtl') {
    const onChange = vi.fn();
    const columns = buildDefaultPageColumns(
      buildDefaultPageSchema(
        { name: 'lead', fields: {} },
        { related: [{ objectName: 'task', relationshipField: 'lead_id', title: 'Tasks' }], hideDiscussion: true },
      ),
    )!;
    const { container } = render(
      <div style={{ direction }}>
        <RecordPageColumns tier="wide" columns={columns} fullPage detailsWidth={400} onDetailsWidthChange={onChange} />
      </div>,
    );
    return { onChange, handle: container.querySelector('[data-record-details-resize]') as HTMLElement };
  }

  it.each([
    ['ltr', 'ArrowRight', 416],
    ['ltr', 'ArrowLeft', 384],
    ['rtl', 'ArrowLeft', 416],
    ['rtl', 'ArrowRight', 384],
  ] as const)('%s: %s takes 400px to %ipx', (direction, key, width) => {
    const { onChange, handle } = renderHandle(direction);
    fireEvent.keyDown(handle, { key });
    expect(onChange).toHaveBeenCalledWith(width);
  });

  it.each([
    ['ltr', 40, 440],
    ['rtl', -40, 440],
    ['rtl', 40, 360],
  ] as const)('%s: a drag of %ipx takes 400px to %ipx', (direction, move, width) => {
    const { onChange, handle } = renderHandle(direction);
    fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
    fireEvent.pointerMove(handle, { clientX: 500 + move });
    fireEvent.pointerUp(handle, { clientX: 500 + move });
    expect(onChange).toHaveBeenCalledWith(width);
  });
});

describe('previous and next record by key (objectstack#44399)', () => {
  it.each([
    ['ltr', 'ArrowRight', 'id3'],
    ['ltr', 'ArrowLeft', 'id1'],
    ['rtl', 'ArrowLeft', 'id3'],
    ['rtl', 'ArrowRight', 'id1'],
  ] as const)('%s: %s opens %s', (direction, key, id) => {
    document.documentElement.style.direction = direction;
    const onNavigate = vi.fn();
    const schema: DetailViewSchema = {
      type: 'detail-view',
      title: 'Contact',
      data: { name: 'John Doe' },
      fields: [{ name: 'name', label: 'Name' }],
      showBack: false,
      recordNavigation: { recordIds: ['id1', 'id2', 'id3'], currentIndex: 1, onNavigate },
    };
    render(<DetailView schema={schema} />);
    fireEvent.keyDown(document, { key });
    expect(onNavigate).toHaveBeenCalledWith(id);
  });
});
