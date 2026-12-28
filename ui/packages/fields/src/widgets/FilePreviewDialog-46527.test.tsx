// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46527 — what a host adds about the file shown: its own control
 * beside the name, whose arrow keys do not move to another file, and a line
 * over the file.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { FilePreviewDialog } from './FilePreviewDialog';

const FILES = [
  { id: 'f1', name: 'notes.html', mimeType: 'text/html', url: '/f1' },
  { id: 'f2', name: 'page.html', mimeType: 'text/html', url: '/f2' },
];
const width = window.innerWidth;
afterEach(() => {
  window.innerWidth = width;
});

it.each([1280, 390])('at %s px both are drawn, and only an arrow key outside the control moves on', (px) => {
  window.innerWidth = px;
  const onIndex = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FilePreviewDialog
        files={FILES}
        index={0}
        open
        onOpenChange={() => {}}
        onIndexChange={onIndex}
        fileControl={<button type="button">Version 2</button>}
        fileNotice={<p>Not the latest</p>}
      />
    </I18nProvider>,
  );
  expect(screen.getByText('Not the latest')).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Version 2' }), { key: 'ArrowRight' });
  expect(onIndex).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByTestId('file-preview-dialog'), { key: 'ArrowRight' });
  expect(onIndex).toHaveBeenCalledWith(1);
});
