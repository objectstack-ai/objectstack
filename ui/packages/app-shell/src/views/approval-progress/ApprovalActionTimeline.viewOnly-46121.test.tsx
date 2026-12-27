// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46121 — a file filed with an approval decision opens in the
 * console's own page for a person who may only view it, and for everyone while
 * the screen is marked. Anyone else opens the file itself, as before.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { FilePreviewHostContext, type FilePreviewItem } from '@object-ui/fields';

const { door } = vi.hoisted(() => ({ door: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => door,
}));

import { ApprovalActionTimeline } from './ApprovalActionTimeline';

const ACTIONS = [
  {
    id: 'a1', request_id: 'r1', action: 'approve', actor_id: 'u1', actor_name: 'Amy',
    created_at: '2026-12-27T08:00:00Z', attachments: [{ id: 'f1', name: 'terms.pdf', mimeType: 'application/pdf', size: 9 }],
  },
];
const tab = { location: { href: '' }, close: vi.fn() };
let open: ReturnType<typeof vi.spyOn>;

const pageHref = vi.fn((file: FilePreviewItem) => `/files/${file.id}`);
function openFile(marked = false) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <FilePreviewHostContext.Provider value={{ marked, pageHref }}>
        <ApprovalActionTimeline actions={ACTIONS} />
      </FilePreviewHostContext.Provider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /terms\.pdf/ }));
}

beforeEach(() => {
  tab.location.href = '';
  open = vi.spyOn(window, 'open').mockReturnValue(tab as never);
});
afterEach(() => {
  cleanup();
  door.mockReset();
  open.mockRestore();
});

describe('ApprovalActionTimeline — view-only files (objectstack#46121)', () => {
  it('a refused download opens the console\'s page for the file', async () => {
    door.mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED' } }), { status: 403 }),
    );
    openFile();
    await waitFor(() => expect(tab.location.href).toBe('/files/f1'));
    // The page knows what the file is only by what it is told here.
    expect(pageHref).toHaveBeenCalledWith({ id: 'f1', name: 'terms.pdf', mimeType: 'application/pdf', size: 9 });
  });

  it('a file the door serves opens as it did', async () => {
    door.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { url: 'https://bucket.test/f1' } })));
    openFile();
    await waitFor(() => expect(tab.location.href).toBe('https://bucket.test/f1'));
  });

  it('on a marked screen the page opens and the file\'s own address is never asked for', () => {
    openFile(true);
    expect(open).toHaveBeenCalledWith('/files/f1', '_blank', 'noopener');
    expect(door).not.toHaveBeenCalled();
  });
});
