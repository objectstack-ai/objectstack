// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46129 — comments on an attachment: each row says how many of its
 * threads are open, one grouped read for the whole list; the button opens the
 * preview with the file's own discussion beside it, posted on the
 * `sys_attachment` row; and moderation asks the RECORD the file is on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx, PreviewModeProvider } from '@object-ui/react';

const { verdicts, can } = vi.hoisted(() => ({
  verdicts: vi.fn((..._args: unknown[]) => true),
  can: vi.fn((..._args: unknown[]) => true),
}));
vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  useRecordVerdict: verdicts,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => ({ ...actual.usePermissions(), can, isLoaded: true }) };
});

import { RecordAttachmentsPanel } from '../RecordAttachmentsPanel';
import { AttachmentLinkContext, type AttachmentLink } from '../attachmentLink';

const ROWS = [
  { id: 'a1', file_id: 'f1', file_name: 'contract.zip', mime_type: 'application/zip', size: 10, uploaded_by: 'u2' },
  { id: 'a2', file_id: 'f2', file_name: 'plan.zip', mime_type: 'application/zip', size: 10, uploaded_by: 'u2' },
];
const COMMENT = {
  id: 'c1',
  thread_id: 'sys_attachment:a1',
  author_id: 'u2',
  author_name: 'Wang Min',
  body: 'Clause 4 needs another look',
  created_at: '2026-12-27T08:00:00.000Z',
};

function makeDataSource() {
  return {
    find: vi.fn(async (object: string, query?: any) => {
      if (object === 'sys_attachment') return { data: ROWS };
      if (object === 'sys_comment') return { data: query?.$filter?.thread_id === 'sys_attachment:a1' && !query?.$skip ? [COMMENT] : [] };
      return { data: [] };
    }),
    create: vi.fn(async (_object: string, row: any) => ({ id: 'c2', ...row })),
    delete: vi.fn(),
    queryGroupHeaders: vi.fn(async () => [{ record_id: 'a1', count: 2 }]),
  };
}

function tree(dataSource: ReturnType<typeof makeDataSource>, enable: Record<string, unknown> = { files: true }, link: AttachmentLink | null = null) {
  const metadata = {
    apps: [], dashboards: [], reports: [], pages: [], loading: false, error: null,
    objects: [{ name: 'crm_deal', enable }],
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null,
    getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  };
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={metadata as never}>
        <AttachmentLinkContext.Provider value={link}>
          <RecordAttachmentsPanel objectName="crm_deal" recordId="r1" dataSource={dataSource} currentUserId="u1" />
        </AttachmentLinkContext.Provider>
      </MetadataCtx.Provider>
    </I18nProvider>
  );
}
const mount = (...args: Parameters<typeof tree>) => render(tree(...args));

beforeEach(() => {
  verdicts.mockClear();
  can.mockReset().mockReturnValue(true);
  // The comment doors and the storage doors: none of them answers here.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
});
afterEach(() => vi.unstubAllGlobals());

describe('RecordAttachmentsPanel — comments on a file (objectstack#46129)', () => {
  it('counts the open threads of every row in one grouped read', async () => {
    const dataSource = makeDataSource();
    mount(dataSource);
    await screen.findByRole('button', { name: 'Comments on contract.zip (2)' });
    expect(screen.getByRole('button', { name: 'Comments on plan.zip' })).toBeInTheDocument();
    expect(dataSource.queryGroupHeaders).toHaveBeenCalledTimes(1);
    expect(dataSource.queryGroupHeaders).toHaveBeenCalledWith(
      'sys_comment',
      expect.objectContaining({ where: expect.objectContaining({ object_name: 'sys_attachment', record_id: { $in: ['a1', 'a2'] } }) }),
    );
  });

  it('the button opens the file with its comments, and a new one is posted on the attachment', async () => {
    const user = userEvent.setup();
    const dataSource = makeDataSource();
    mount(dataSource);
    await user.click(await screen.findByRole('button', { name: 'Comments on contract.zip (2)' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    expect(await within(dialog).findByText('Clause 4 needs another look')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox'), 'Done{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(dataSource.create).toHaveBeenCalledWith(
        'sys_comment',
        expect.objectContaining({ thread_id: 'sys_attachment:a1', body: 'Done' }),
        expect.anything(),
      ),
    );
  });

  it('whether the reader moderates is asked of the record, not of the attachment', async () => {
    const user = userEvent.setup();
    mount(makeDataSource());
    await user.click(await screen.findByRole('button', { name: 'Comments on contract.zip (2)' }));
    await screen.findByText('Clause 4 needs another look');
    expect(verdicts).toHaveBeenCalledWith('crm_deal', 'r1', 'update', true);
    expect(verdicts.mock.calls.filter(([object]) => object === 'sys_attachment')).toEqual([]);
  });

  it('opening the file by its name leaves the comments closed', async () => {
    const user = userEvent.setup();
    mount(makeDataSource());
    await user.click(await screen.findByRole('button', { name: 'contract.zip' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    expect(within(dialog).getByRole('button', { name: 'Comments (2)' })).toHaveAttribute('aria-pressed', 'false');
    expect(dialog.querySelector('[data-comments-panel]')).toBeNull();
  });

  it('a link to a file opens it with its comments; closing it tells the page', async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    mount(makeDataSource(), undefined, { attachmentId: 'a1', threadId: 'c1', commentId: null, onClosed });
    const dialog = await screen.findByTestId('file-preview-dialog');
    expect(within(dialog).getByText('contract.zip')).toBeInTheDocument();
    expect(await within(dialog).findByText('Clause 4 needs another look')).toBeInTheDocument();
    await user.keyboard('{Escape}{Escape}');
    await waitFor(() => expect(screen.queryByTestId('file-preview-dialog')).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('Back out of a link closes the file', async () => {
    const ds = makeDataSource();
    const link = { attachmentId: 'a1', threadId: 'c1', commentId: null, onClosed: vi.fn() };
    const { rerender } = mount(ds, undefined, link);
    await screen.findByTestId('file-preview-dialog');
    rerender(tree(ds, undefined, null));
    await waitFor(() => expect(screen.queryByTestId('file-preview-dialog')).toBeNull());
  });

  it('a link to a file the list does not hold opens nothing', async () => {
    mount(makeDataSource(), undefined, { attachmentId: 'gone', threadId: 'c1', commentId: null, onClosed: vi.fn() });
    await screen.findByRole('button', { name: 'contract.zip' });
    expect(screen.queryByTestId('file-preview-dialog')).toBeNull();
  });

  it.each([
    ['the object has its discussion off', { files: true, feeds: false }, () => true],
    ['the reader may not read comments', { files: true }, (object: unknown) => object !== 'sys_comment'],
  ])('offers nothing and asks nothing where %s', async (_when, enable, grants) => {
    can.mockImplementation(grants);
    const dataSource = makeDataSource();
    mount(dataSource, enable);
    await screen.findByRole('button', { name: 'contract.zip' });
    expect(screen.queryByRole('button', { name: /^Comments on/ })).toBeNull();
    expect(dataSource.queryGroupHeaders).not.toHaveBeenCalled();
  });

  it('offers nothing and asks nothing on a preview surface', async () => {
    const dataSource = makeDataSource();
    render(<PreviewModeProvider>{tree(dataSource)}</PreviewModeProvider>);
    await screen.findByRole('button', { name: 'contract.zip' });
    expect(screen.queryByRole('button', { name: /^Comments on/ })).toBeNull();
    expect(dataSource.queryGroupHeaders).not.toHaveBeenCalled();
  });
});
