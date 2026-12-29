// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46527 — versions in the file preview: the menu opens an old
 * version through its own file, the line over it goes back or restores, and an
 * earlier comment names the version it was written on. One read of the versions
 * serves the menu and the marks, and a file with one version is never asked for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';

const { state } = vi.hoisted(() => ({ state: { create: true, restricted: false } }));
vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  useRecordVerdict: () => true,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      can: (object: string, action: string) => object !== 'sys_attachment' || action !== 'create' || state.create,
      isLoaded: true,
      fileDownloadsRestricted: state.restricted,
    }),
  };
});

// Loaded on first use by the panel; loaded here, no wait below covers them.
import { versionAtTime } from '../AttachmentComments';
import type { AttachmentVersion } from '../AttachmentVersionDialogs';
import { RecordNotEditableContext, recordRef } from '../attachmentLink';
import { RecordAttachmentsPanel } from '../RecordAttachmentsPanel';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`;
const version = (versionNumber: number, at: number, current = false): AttachmentVersion => ({
  versionNumber, current, fileId: `f${versionNumber}`, fileName: 'contract.zip', mimeType: 'application/zip',
  size: 1024 * versionNumber, uploadedBy: 'u2', uploadedByName: `Person ${versionNumber}`, uploadedAt: day(at), note: null,
});

let versions: AttachmentVersion[];
let calls: Array<{ call: string; body?: any }>;
let restoreRefusal: string | null;
let readGate: Promise<void> | undefined;
/** What the first reads of the rows still answer, when they are older than the versions. */
let rowsBehind: AttachmentVersion[];
/** What a later read of the rows finds: an attachment added on top, or the open one deleted. */
let laterRows: 'added' | 'deleted' | undefined;
const sent = (call: string) => calls.filter((c) => c.call === call);
const VERSIONS = 'GET /attachments/a1/versions';
const RESTORE = 'POST /attachments/a1/versions/1/restore';

const fetchImpl = async (input: unknown, init?: RequestInit) => {
  const call = `${init?.method ?? 'GET'} ${String(input).replace('/api/v1', '')}`;
  calls.push({ call, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  if (call === VERSIONS) await readGate;
  if (call === VERSIONS) return answer(200, { success: true, data: { attachmentId: 'a1', versions } });
  if (call === RESTORE) {
    if (restoreRefusal) return answer(409, { success: false, error: { code: restoreRefusal, message: 'x' } });
    versions = [{ ...versions.at(-1)!, versionNumber: 3, current: true, uploadedAt: day(20) }, ...versions.map((v) => ({ ...v, current: false }))];
    return answer(200, { success: true, data: { attachmentId: 'a1', fileId: 'f1', versionNumber: 3 } });
  }
  if (/\/storage\/files\/f\d\/url\?purpose=(view|download)$/.test(call)) {
    return state.restricted
      ? answer(403, { success: false, error: { code: 'FILE_DOWNLOAD_NOT_PERMITTED', message: 'x' } })
      : answer(200, { success: true, data: { url: `https://bucket.test/${call.split('/')[3]}` } });
  }
  if (call.endsWith('/preview/url')) return answer(415, { success: false, error: { code: 'PREVIEW_TYPE_UNSUPPORTED', message: 'x' } });
  return answer(404, {});
};

const comment = (id: string, at: number) => ({
  id, thread_id: 'sys_attachment:a1', author_id: 'u2', author_name: 'Li Wei', body: `comment ${id}`, created_at: day(at),
});
const dataSource = {
  find: async (object: string, query?: any) => {
    if (object === 'sys_attachment') {
      const behind = rowsBehind.shift();
      const now = behind ?? versions.find((v) => v.current)!;
      const later = behind ? undefined : laterRows;
      return {
        data: [
          ...(later === 'added' ? [{ id: 'c1', file_id: 'f8', file_name: 'new.zip', mime_type: 'application/zip', size: 10 }] : []),
          { id: 'a1', file_id: now.fileId, file_name: 'contract.zip', mime_type: 'application/zip', size: 10, version_number: versions.length > 1 ? now.versionNumber : null },
          { id: 'b1', file_id: 'f9', file_name: 'plan.zip', mime_type: 'application/zip', size: 10 },
        ].filter((row) => later !== 'deleted' || row.id !== 'a1'),
      };
    }
    if (object === 'sys_comment' && query?.$filter?.thread_id === 'sys_attachment:a1' && !query?.$skip) {
      return { data: [comment('early', 5), comment('late', 15)] };
    }
    return { data: [] };
  },
  queryGroupHeaders: async () => [],
};

async function open(name = 'contract.zip', notEditable: string | null = null) {
  const user = userEvent.setup();
  const metadata = {
    apps: [], dashboards: [], reports: [], pages: [], loading: false, error: null, objects: [{ name: 'crm_deal', enable: { files: true } }],
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null,
    getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={metadata as never}>
        <RecordNotEditableContext.Provider value={notEditable}>
          <RecordAttachmentsPanel objectName="crm_deal" recordId="r1" dataSource={dataSource} currentUserId="u1" />
        </RecordNotEditableContext.Provider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await user.click(await screen.findByRole('button', { name }));
  return { user, dialog: await screen.findByTestId('file-preview-dialog') };
}
type Opened = Awaited<ReturnType<typeof open>>;
const menuButton = (dialog: HTMLElement, n: number) => within(dialog).findByRole('button', { name: `Version ${n}` });
async function show({ user, dialog }: Opened, from: number, to: number) {
  await user.click(await menuButton(dialog, from));
  await user.click(await screen.findByRole('menuitemradio', { name: new RegExp(`^Version ${to}`) }));
  await menuButton(dialog, to);
}

/** Restoring is in the version menu, below the versions. */
async function pickRestore({ user, dialog }: Opened) {
  await user.click(await menuButton(dialog, 1));
  await user.click(await screen.findByRole('menuitem', { name: 'Restore version 1' }));
}
async function restoreOffered({ user, dialog }: Opened) {
  await user.click(await menuButton(dialog, 1));
  await screen.findByRole('menuitemradio', { name: /^Version 1/ });
  return screen.queryByRole('menuitem', { name: /Restore/ }) !== null;
}

beforeEach(() => {
  state.create = true;
  state.restricted = false;
  versions = [version(2, 10, true), version(1, 1)];
  calls = [];
  restoreRefusal = null;
  readGate = undefined;
  rowsBehind = [];
  laterRows = undefined;
  vi.stubGlobal('fetch', fetchImpl);
  vi.stubGlobal('open', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('the file preview switches versions (objectstack#46527)', () => {
  it('a file with one version has no menu, and its versions are not asked for', async () => {
    versions = [version(1, 1, true)];
    const { dialog } = await open();
    await within(dialog).findByText(/cannot be previewed/);
    expect(within(dialog).queryByRole('button', { name: /^Version/ })).toBeNull();
    expect(sent(VERSIONS)).toEqual([]);
  });

  it('an old version is read, described and downloaded by its own file, and the latest is one press away', async () => {
    const opened = await open();
    const { user, dialog } = opened;
    await show(opened, 2, 1);
    expect(dialog).toHaveTextContent('1.0 KB · Person 1');
    await within(dialog).findByText('You are viewing version 1, not the latest.');
    await waitFor(() => expect(sent('GET /storage/files/f1/preview/url')).toHaveLength(1));
    await user.click(within(dialog).getAllByRole('button', { name: 'Download' })[0]!);
    await waitFor(() => expect(window.open).toHaveBeenCalledWith('https://bucket.test/f1', '_blank', 'noopener,noreferrer'));
    await user.click(within(dialog).getByRole('button', { name: 'View the latest' }));
    await menuButton(dialog, 2);
    expect(dialog.querySelector('[data-preview-old-version]')).toBeNull();
    expect(dialog).toHaveTextContent('Person 2');
  });

  it('an arrow key in the menu stays there; the next file opens on its own current version', async () => {
    const opened = await open();
    const { user, dialog } = opened;
    await show(opened, 2, 1);
    (await menuButton(dialog, 1)).focus();
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByText('contract.zip')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next file' }));
    expect(await within(dialog).findByText('plan.zip')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Version/ })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Previous file' }));
    await menuButton(dialog, 2);
    expect(dialog.querySelector('[data-preview-old-version]')).toBeNull();
  });

  it('restores after the same question as the history, and shows the new current version', async () => {
    const opened = await open();
    const { user, dialog } = opened;
    await show(opened, 2, 1);
    await pickRestore(opened);
    const question = await screen.findByRole('alertdialog');
    expect(question).toHaveTextContent('The content of version 1 becomes the new version 3');
    expect(sent(RESTORE)).toEqual([]);
    await user.click(within(question).getByRole('button', { name: 'Restore' }));
    await menuButton(dialog, 3);
    expect(sent(RESTORE)[0]!.body).toEqual({ note: 'Restored from version 1', expectedFileId: 'f2' });
    expect(dialog.querySelector('[data-preview-old-version]')).toBeNull();
  });

  it('the replaced version does not come back while the new list is on its way', async () => {
    const opened = await open();
    const { user, dialog } = opened;
    await show(opened, 2, 1);
    let release = () => {};
    readGate = new Promise((resolve) => { release = resolve; });
    await pickRestore(opened);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(sent(VERSIONS)).toHaveLength(2));
    expect(await menuButton(dialog, 1)).toBeInTheDocument();
    release();
    await menuButton(dialog, 3);
    expect(dialog.querySelector('[data-preview-old-version]')).toBeNull();
  });

  it('a version added since the list was read is shown and downloaded as itself, and the list is read again', async () => {
    rowsBehind = [version(2, 10, true)];
    versions = [version(3, 20, true), version(2, 10), version(1, 1)];
    const { user, dialog } = await open();
    await menuButton(dialog, 3);
    expect(dialog).toHaveTextContent('Person 3');
    await user.click(within(dialog).getAllByRole('button', { name: 'Download' })[0]!);
    await waitFor(() => expect(window.open).toHaveBeenCalledWith('https://bucket.test/f3', '_blank', 'noopener,noreferrer'));
    expect(await screen.findByText('Version 3', { selector: '[data-attachment-version-mark]' })).toBeInTheDocument();
  });

  it('stays on its file when a read puts another attachment before it', async () => {
    rowsBehind = [version(2, 10, true)];
    laterRows = 'added';
    versions = [version(3, 20, true), version(2, 10), version(1, 1)];
    const { dialog } = await open();
    expect(await screen.findByText('new.zip')).toBeInTheDocument();
    await menuButton(dialog, 3);
    expect(within(dialog).getByText('contract.zip')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('2 / 3');
  });

  it('closes when a read no longer finds its attachment, and shows no neighbour', async () => {
    rowsBehind = [version(2, 10, true)];
    laterRows = 'deleted';
    versions = [version(3, 20, true), version(2, 10), version(1, 1)];
    let release = () => {};
    readGate = new Promise((resolve) => { release = resolve; });
    await open();
    release();
    await waitFor(() => expect(screen.queryByTestId('file-preview-dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'plan.zip' })).toBeInTheDocument();
  });

  it('a refused restore is said over the version still shown', async () => {
    restoreRefusal = 'ATTACHMENT_VERSION_CHANGED';
    const opened = await open();
    const { user, dialog } = opened;
    await show(opened, 2, 1);
    await pickRestore(opened);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('nothing was restored'));
    expect(await menuButton(dialog, 1)).toBeInTheDocument();
  });

  it('who may only view gets an old version with no download, and no restore', async () => {
    state.create = false;
    state.restricted = true;
    const opened = await open();
    await show(opened, 2, 1);
    await waitFor(() => expect(sent('GET /storage/files/f1/preview/url')).toHaveLength(1));
    expect(within(opened.dialog).queryByRole('button', { name: /Download|Print|Restore/ })).toBeNull();
    expect(await restoreOffered(opened)).toBe(false);
  });

  it('on a record its page knows is not theirs to edit, neither upload nor restore is offered', async () => {
    const opened = await open('contract.zip', recordRef('crm_deal', 'r1'));
    expect(document.querySelector('[data-attachments-drop]')).toBeNull();
    await show(opened, 2, 1);
    await within(opened.dialog).findByRole('button', { name: 'View the latest' });
    expect(await restoreOffered(opened)).toBe(false);
  });

  it('what the page knows of another record hides nothing here', async () => {
    const opened = await open('contract.zip', recordRef('crm_deal', 'r2'));
    expect(document.querySelector('[data-attachments-drop]')).not.toBeNull();
    await show(opened, 2, 1);
    expect(await restoreOffered(opened)).toBe(true);
  });

  it('an earlier comment names its version, from the read the menu made', async () => {
    const { user, dialog } = await open();
    await menuButton(dialog, 2);
    await user.click(within(dialog).getByRole('button', { name: 'Comments' }));
    const item = async (id: string) => (await within(dialog).findByText(`comment ${id}`)).closest('[data-comment-item]')!;
    expect((await item('early')).querySelector('[data-comment-mark]')).toHaveTextContent('Version 1');
    expect((await item('late')).querySelector('[data-comment-mark]')).toBeNull();
    expect(sent(VERSIONS)).toHaveLength(1);
  });
});

describe('the version a comment was written on', () => {
  it('is the latest one not added after it, a restore included', () => {
    const list = [version(3, 20, true), version(2, 10), version(1, 1)];
    expect(versionAtTime(list, day(9))).toBe(1);
    expect(versionAtTime(list, day(10))).toBe(2);
    expect(versionAtTime(list, day(19))).toBe(2);
    expect(versionAtTime(list, day(20))).toBeUndefined();
  });

  it('is not named when the comment is older than every version kept, or has no time', () => {
    const list = [version(3, 20, true), version(2, 10)];
    expect(versionAtTime(list, day(9))).toBeUndefined();
    expect(versionAtTime(list, undefined)).toBeUndefined();
  });
});
