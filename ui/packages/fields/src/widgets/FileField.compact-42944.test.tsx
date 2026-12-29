/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42944 — `compact` draws `FileField` as one upload button for a
 * host that gives the field one cell among others (the record page's edit
 * state). What it uploads, and where a dropped file may land, do not change.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UploadAdapter } from '@object-ui/types';
import { FileField } from './FileField';
import { UploadProvider } from './UploadProvider';

afterEach(() => cleanup());

const field = { name: 'files', label: 'Files', type: 'file', multiple: true } as React.ComponentProps<typeof FileField>['field'];
const upload = vi.fn<UploadAdapter['upload']>(async () => ({
  url: '/f/a.pdf',
  name: 'a.pdf',
  size: 1,
  mimeType: 'application/pdf',
  meta: { fileId: 'file_a' },
}));

function draw(props: Partial<React.ComponentProps<typeof FileField>> = {}) {
  const onChange = vi.fn();
  const view = render(
    <UploadProvider adapter={{ name: 'test', upload }}>
      <FileField field={field} value={null} onChange={onChange} compact {...props} />
    </UploadProvider>,
  );
  return { ...view, onChange };
}
const button = () => screen.getByTestId('file-field-compact-button');

describe('FileField compact (objectstack#42944)', () => {
  it('draws one button and no dropzone', () => {
    const { container } = draw();
    expect(button().tagName).toBe('BUTTON');
    expect(button().textContent).toBe('Upload');
    expect(container.querySelector('.border-dashed')).toBeNull();
    expect(screen.queryByText('Drag & drop files here')).toBeNull();
  });

  it('control: without it the field keeps the full dropzone', () => {
    const { container } = draw({ compact: undefined });
    expect(container.querySelector('.border-dashed')).not.toBeNull();
    expect(screen.queryByTestId('file-field-compact-button')).toBeNull();
  });

  it('the button opens the file picker', () => {
    const { container } = draw();
    const click = vi.spyOn(container.querySelector('input[type="file"]') as HTMLInputElement, 'click');
    fireEvent.click(button());
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('a file dropped on the button is uploaded, once, and the page does not open it', async () => {
    const { onChange } = draw();
    fireEvent.dragOver(button());
    expect(button().textContent).toBe('Drop files here');
    const drop = createEvent.drop(button(), {
      dataTransfer: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] },
    });
    fireEvent(button(), drop);
    expect(drop.defaultPrevented).toBe(true);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(['file_a']));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(button().textContent).toBe('Upload');
  });

  it('lists its files with a remove button, as the full face does', () => {
    const { container, onChange } = draw({ value: [{ id: 'f1', name: 'a.pdf' }, { id: 'f2', name: 'b.pdf' }] });
    expect(screen.getByText('a.pdf')).toBeTruthy();
    fireEvent.click(container.querySelector('button:has(.lucide-x)')!);
    expect(onChange).toHaveBeenCalledWith([{ id: 'f2', name: 'b.pdf' }]);
  });

  it('carries the refusal mark and the host’s label on the button, and a 44 px target below `sm`', () => {
    draw({ error: 'Files is required', 'aria-labelledby': 'files-label' } as never);
    expect(button().getAttribute('aria-invalid')).toBe('true');
    expect(button().getAttribute('aria-labelledby')).toBe('files-label');
    expect(button().className).toContain('min-h-[44px]');
  });
});
