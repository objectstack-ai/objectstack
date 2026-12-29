/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46129 — the preview's side panel: a button in the dialog opens
 * it beside the file, for a file the dialog cannot draw as well, and what is
 * typed in it never moves the file or closes the dialog.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { FilePreviewDialog } from './FilePreviewDialog';

const FILES = [
  { id: 'f1', name: 'notes.html', mimeType: 'text/html', url: '/f1' },
  { id: 'f2', name: 'page.html', mimeType: 'text/html', url: '/f2' },
];

function Host({ onClose, onIndex, count = 3 }: { onClose: () => void; onIndex: (i: number) => void; count?: number }) {
  const [open, setOpen] = React.useState(false);
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewDialog
        files={FILES}
        index={0}
        open
        onOpenChange={(next) => !next && onClose()}
        onIndexChange={onIndex}
        panel={{
          label: 'Comments',
          icon: <span />,
          count,
          open,
          onOpenChange: setOpen,
          render: (close, overFile) => (
            <div data-testid="panel" data-over={String(overFile)}>
              <input aria-label="Comment" />
              <button type="button" onClick={close}>Close comments</button>
            </div>
          ),
        }}
      />
    </I18nProvider>
  );
}

function mount(count?: number) {
  const onClose = vi.fn();
  const onIndex = vi.fn();
  render(<Host onClose={onClose} onIndex={onIndex} count={count} />);
  return { onClose, onIndex };
}

const width = window.innerWidth;
afterEach(() => {
  window.innerWidth = width;
});

describe('FilePreviewDialog — the side panel (objectstack#46129)', () => {
  it('opens beside a file that has no preview, and the button carries the number', () => {
    mount();
    expect(screen.queryByTestId('panel')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Comments (3)' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('panel')).toHaveAttribute('data-over', 'false');
    expect(document.querySelector('[data-preview-state="unsupported"]')).not.toBeNull();
  });

  it('with nothing to count, the button is its icon alone', () => {
    mount(0);
    expect(screen.getByRole('button', { name: 'Comments' })).toHaveTextContent('');
  });

  it('an arrow key in the panel does not move to another file; one outside it does', () => {
    const { onIndex } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Comments (3)' }));
    fireEvent.keyDown(screen.getByLabelText('Comment'), { key: 'ArrowRight' });
    expect(onIndex).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('file-preview-dialog'), { key: 'ArrowRight' });
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it('Escape in the panel closes the panel and puts the focus on its button; the next one closes the dialog', () => {
    const { onClose } = mount();
    const toggle = screen.getByRole('button', { name: 'Comments (3)' });
    fireEvent.click(toggle);
    const field = screen.getByLabelText('Comment');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(toggle).toHaveFocus();
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape pressed on the file closes an open panel before the dialog', () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Comments (3)' }));
    fireEvent.keyDown(screen.getByTestId('file-preview-dialog'), { key: 'Escape' });
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('on a phone the panel covers the file and says so to its content', () => {
    window.innerWidth = 390;
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Comments (3)' }));
    expect(screen.getByTestId('panel')).toHaveAttribute('data-over', 'true');
  });
});
