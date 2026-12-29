/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44729 — a file uploading in a line-items cell holds the uploading
 * scope around the grid, as a `FileField` does. A line is written by the same
 * Save as its record, so a host that gates that Save on the scope must see the
 * line's upload. The hold ends after the value has reached the line, and lasts
 * while the grid is unmounted.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import type { UploadAdapter } from '@object-ui/types';
import { UploadProvider } from './UploadProvider';
import { UploadingScopeProvider, useUploadingScope } from './uploadingScope';

afterEach(cleanup);

const columns = [{ name: 'receipt', label: 'Receipt', type: 'file' as const }];

function setup() {
  let settle!: () => void;
  const gate = new Promise<void>((r) => { settle = r; });
  const adapter: UploadAdapter = {
    name: 'deferred',
    upload: async (f) => {
      await gate;
      return { url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: 'file_123' } };
    },
  };
  const onChange = vi.fn();
  function Host() {
    const scope = useUploadingScope();
    const [shown, setShown] = React.useState(true);
    const [rows, setRows] = React.useState<Array<Record<string, unknown>>>([{ receipt: null }]);
    return (
      <UploadProvider adapter={adapter}>
        <span data-testid="any">{String(scope.anyUploading)}</span>
        <button type="button" onClick={() => setShown(false)}>hide</button>
        <UploadingScopeProvider scope={scope}>
          {shown && (
            <GridField
              value={rows}
              onChange={(next: any) => { onChange(next); setRows(next); }}
              field={{ name: 'lines', type: 'grid', columns } as any}
            />
          )}
        </UploadingScopeProvider>
      </UploadProvider>
    );
  }
  const view = render(<Host />);
  const pick = () => act(async () => {
    fireEvent.change(view.container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['x'], 'receipt.pdf', { type: 'application/pdf' })] },
    });
  });
  return { onChange, pick, settle: () => act(async () => settle()) };
}

const any = () => screen.getByTestId('any').textContent;

describe('a line cell upload holds the uploading scope (objectstack#44729)', () => {
  it('holds from the pick until the file id is on the line', async () => {
    const { onChange, pick, settle } = setup();
    expect(any()).toBe('false');
    await pick();
    expect(any()).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    await settle();
    expect(any()).toBe('false');
    expect(onChange.mock.lastCall![0][0].receipt).toBe('file_123');
  });

  it('keeps holding after the grid unmounts, until the upload settles', async () => {
    const { pick, settle } = setup();
    await pick();
    fireEvent.click(screen.getByText('hide'));
    expect(any()).toBe('true');
    await settle();
    expect(any()).toBe('false');
  });
});
