// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46526 — versions in the attachments panel: a new version is
 * uploaded over the file the user saw, the history is read, downloaded and
 * restored from, a lost race asks before anything is replaced, and a file named
 * like a listed attachment is never merged unasked.
 *
 * The server stands in as one small store behind `fetch`, with the answers of
 * the storage doors and of `/api/v1/attachments/:id/versions`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { PreviewModeProvider } from '@object-ui/react';

const { state } = vi.hoisted(() => ({ state: { restricted: false, create: true } }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      can: (object: string, action: string) => object === 'sys_attachment' && (action === 'read' || (action === 'create' && state.create)),
      isLoaded: true,
      fileDownloadsRestricted: state.restricted,
    }),
  };
});

// The panel loads the dialogs on first use; loaded here, no wait below covers it.
import '../AttachmentVersionDialogs';
import { RecordAttachmentsPanel } from '../RecordAttachmentsPanel';

type Version = { versionNumber: number; fileId: string; fileName: string; uploadedBy: string; uploadedByName?: string; note: string | null };

/** One attachment `a1`, "contract.pdf", with `versions`, oldest first. */
class Server {
  versions: Version[];
  others: Array<{ id: string; file_id: string; file_name: string }> = [];
  /** What the storage and version doors were asked, as `METHOD path`. */
  calls: Array<{ call: string; body?: any }> = [];
  refuse: Record<string, { status: number; code: string }> = {};
  servedFiles: string[] | 'all' = 'all';
  private uploads = 0;
  constructor(count: number) {
    this.versions = Array.from({ length: count }, (_, i) => ({
      versionNumber: i + 1,
      fileId: `f${i + 1}`,
      fileName: 'contract.pdf',
      uploadedBy: i === 0 ? 'u2' : 'u3',
      uploadedByName: i === 0 ? 'Li Wei' : 'Wang Fang',
      note: i === 0 ? null : `note ${i + 1}`,
    }));
  }
  get current() {
    return this.versions[this.versions.length - 1]!;
  }
  add(version: Omit<Version, 'versionNumber'>) {
    this.versions.push({ ...version, versionNumber: this.current.versionNumber + 1 });
    return this.current.versionNumber;
  }
  rows() {
    return [
      {
        id: 'a1', file_id: this.current.fileId, file_name: this.current.fileName, mime_type: 'application/pdf', size: 2048,
        uploaded_by: { id: 'u2', name: 'Li Wei' }, version_number: this.versions.length > 1 ? this.current.versionNumber : null,
      },
      ...this.others.map((row) => ({ mime_type: 'application/pdf', size: 10, uploaded_by: 'u2', ...row })),
    ];
  }
  sent(call: string) {
    return this.calls.filter((c) => c.call === call).map((c) => c.body);
  }
  fetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const path = String(input).replace('/api/v1', '');
    const call = `${init?.method ?? 'GET'} ${path}`;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    this.calls.push({ call, body });
    const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
    const no = (status: number, code: string) => new Response(JSON.stringify({ success: false, error: { code, message: code } }), { status });
    const refusal = this.refuse[call];
    if (refusal) return no(refusal.status, refusal.code);
    const moved = (expected: string) => expected !== this.current.fileId;
    if (path === '/storage/upload/presigned') return ok({ uploadUrl: `/put/${++this.uploads}`, fileId: `up${this.uploads}` });
    if (path === '/storage/upload/complete') {
      const next = body.newVersionOf;
      if (!next) return ok({ attachmentId: `new-${body.fileId}` });
      if (moved(next.expectedFileId)) return no(409, 'ATTACHMENT_VERSION_CHANGED');
      return ok({ attachmentId: 'a1', versionNumber: this.add({ fileId: body.fileId, fileName: 'contract.pdf', uploadedBy: 'u1', note: next.note ?? null }) });
    }
    if (path === '/attachments/a1/versions') {
      const versions = [...this.versions].reverse().map((v) => ({
        ...v, current: v === this.current, mimeType: 'application/pdf', size: 2048, uploadedAt: '2026-12-28T06:20:00.000Z',
      }));
      return ok({ attachmentId: 'a1', versions });
    }
    const restore = /^\/attachments\/a1\/versions\/(\d+)\/restore$/.exec(path);
    if (restore) {
      if (moved(body.expectedFileId)) return no(409, 'ATTACHMENT_VERSION_CHANGED');
      const old = this.versions.find((v) => v.versionNumber === Number(restore[1]))!;
      return ok({ attachmentId: 'a1', fileId: old.fileId, versionNumber: this.add({ ...old, uploadedBy: 'u1', note: body.note }) });
    }
    const file = /^\/storage\/files\/([^/]+)\/url\?purpose=(?:view|download)$/.exec(path)?.[1];
    if (file) {
      return this.servedFiles === 'all' || this.servedFiles.includes(file) ? ok({ url: `https://bucket.test/${file}` }) : no(403, 'FILE_DOWNLOAD_NOT_PERMITTED');
    }
    return no(404, 'NOT_FOUND');
  };
}

let server: Server;
const opened = vi.fn();

async function mount(versions: number, setup?: (s: Server) => void, preview = false) {
  server = new Server(versions);
  setup?.(server);
  vi.stubGlobal('fetch', server.fetch);
  // The bytes of an upload go through XHR: sent, and answered at once.
  vi.stubGlobal('XMLHttpRequest', class {
    status = 200;
    upload = {};
    onload?: () => void;
    open() {}
    setRequestHeader() {}
    abort() {}
    send() {
      server.calls.push({ call: 'BYTES' });
      queueMicrotask(() => this.onload?.());
    }
  });
  const panel = (
    <RecordAttachmentsPanel objectName="crm_deal" recordId="r1" currentUserId="u1" dataSource={{ find: vi.fn(async () => ({ data: server.rows() })) }} />
  );
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      {preview ? <PreviewModeProvider>{panel}</PreviewModeProvider> : panel}
    </I18nProvider>,
  );
  await screen.findByRole('button', { name: 'contract.pdf' });
  return userEvent.setup();
}
type User = Awaited<ReturnType<typeof mount>>;

const pdf = (name = 'contract.pdf') => new File(['x'], name, { type: 'application/pdf' });
const openMenu = (user: User) => user.click(screen.getByRole('button', { name: 'More for contract.pdf' }));
async function choose(user: User, item: string) {
  await openMenu(user);
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
/** The file the system's own picker hands back; it is no part of the page. */
const pickVersion = (file: File) =>
  fireEvent.change(document.querySelector<HTMLInputElement>('[data-attachment-version-input]')!, { target: { files: [file] } });
async function uploadVersion(user: User, note?: string) {
  await choose(user, 'Upload new version');
  pickVersion(pdf());
  const dialog = await screen.findByTestId('attachment-version-upload');
  if (note) await user.type(within(dialog).getByRole('textbox'), note);
  await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
}
const mark = (version: number) => ({ name: `Version ${version} of contract.pdf: show version history` });
const line = (version: number) => document.querySelector<HTMLElement>(`[data-attachment-version="${version}"]`)!;
async function openHistory(user: User) {
  await choose(user, 'Version history');
  const dialog = await screen.findByTestId('attachment-version-history');
  await waitFor(() => expect(line(1)).toBeInTheDocument());
  return dialog;
}

beforeEach(() => {
  state.restricted = false;
  state.create = true;
  opened.mockReset();
  vi.stubGlobal('open', opened);
});
afterEach(() => vi.unstubAllGlobals());

describe('RecordAttachmentsPanel — a new version', () => {
  it('uploads over the file the row showed, with the note, and the row says the number', async () => {
    const user = await mount(1);
    expect(screen.queryByRole('button', { name: /show version history/ })).toBeNull();
    await uploadVersion(user, 'Price corrected');
    expect(await screen.findByRole('button', mark(2))).toBeInTheDocument();
    expect(server.sent('POST /storage/upload/complete')).toEqual([
      { fileId: 'up1', newVersionOf: { attachmentId: 'a1', note: 'Price corrected', expectedFileId: 'f1' } },
    ]);
    expect(screen.getAllByRole('button', { name: 'contract.pdf' })).toHaveLength(1);
  });

  it('says what the upload will be, and another file can be chosen first', async () => {
    const user = await mount(3);
    await choose(user, 'Upload new version');
    pickVersion(pdf('wrong.pdf'));
    const dialog = await screen.findByTestId('attachment-version-upload');
    expect(dialog).toHaveTextContent('contract.pdf, now version 3');
    expect(dialog).toHaveTextContent('This becomes version 4. Version 3 is kept');
    pickVersion(pdf('right.pdf'));
    expect(within(dialog).getByText('right.pdf')).toBeInTheDocument();
    expect(within(dialog).queryByText('wrong.pdf')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(server.calls).toEqual([]);
  });

  it('a refusal is the row\'s, in words, and Retry sends it again', async () => {
    const user = await mount(1, (s) => {
      s.refuse['POST /storage/upload/complete'] = { status: 403, code: 'ATTACHMENT_PARENT_ACCESS' };
    });
    await uploadVersion(user);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("You don't have access to attach files to this record."));
    server.refuse = {};
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', mark(2))).toBeInTheDocument();
  });
});

describe('RecordAttachmentsPanel — somebody else was first', () => {
  const byWang = { fileId: 'theirs', fileName: 'contract.pdf', uploadedBy: 'u3', uploadedByName: 'Wang Fang', note: null };
  async function loseTheRace() {
    const user = await mount(1);
    server.add(byWang);
    await uploadVersion(user, 'mine');
    const dialog = await screen.findByTestId('attachment-version-changed');
    await within(dialog).findByText(/While you were uploading, Wang Fang added version 2/);
    return { user, dialog };
  }

  it('uploading as the next one completes the same upload, without its bytes again', async () => {
    const { user, dialog } = await loseTheRace();
    await user.click(within(dialog).getByRole('button', { name: 'Upload as version 3' }));
    expect(await screen.findByRole('button', mark(3))).toBeInTheDocument();
    expect(server.sent('POST /storage/upload/complete')).toEqual([
      { fileId: 'up1', newVersionOf: { attachmentId: 'a1', note: 'mine', expectedFileId: 'f1' } },
      { fileId: 'up1', newVersionOf: { attachmentId: 'a1', note: 'mine', expectedFileId: 'theirs' } },
    ]);
    expect(server.sent('BYTES')).toHaveLength(1);
  });

  it('looking at theirs keeps the upload waiting; Cancel gives it up', async () => {
    const { user, dialog } = await loseTheRace();
    await user.click(within(dialog).getByRole('button', { name: 'View version 2' }));
    await screen.findByTestId('file-preview-dialog');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await user.click(within(await screen.findByTestId('attachment-version-changed')).getByRole('button', { name: 'Cancel' }));
    expect(document.querySelector('[data-attachment-upload]')).toBeNull();
    expect(server.versions).toHaveLength(2);
  });
});

const dialogOf = () => screen.getByTestId('attachment-version-history');
/** Restoring is in the version's own menu, off its row. */
async function pickRestore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(line(1)).getByRole('button', { name: 'More for Version 1' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Restore version 1' }));
}

describe('RecordAttachmentsPanel — version history', () => {
  it('lists every version with its note, and downloads an old one by its own file', async () => {
    const user = await mount(3);
    await user.click(screen.getByRole('button', mark(3)));
    await waitFor(() => expect(line(3)).toHaveTextContent('Current'));
    expect(line(2)).toHaveTextContent('note 2');
    expect(line(2)).toHaveTextContent('Wang Fang');
    expect(line(1)).toHaveTextContent('No note');
    expect(within(line(3)).queryByRole('button', { name: /^More/ })).toBeNull();
    expect(within(dialogOf()).queryByRole('button', { name: /^Restore/ })).toBeNull();
    await user.click(within(line(1)).getByRole('button', { name: 'Download version 1' }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith('https://bucket.test/f1', '_blank', 'noopener,noreferrer'));
  });

  it('restores after a question, over the version it showed, with a note in the user\'s language', async () => {
    const user = await mount(2);
    await openHistory(user);
    await pickRestore(user);
    const question = await screen.findByRole('alertdialog');
    expect(question).toHaveTextContent('The content of version 1 becomes the new version 3');
    expect(server.sent('POST /attachments/a1/versions/1/restore')).toEqual([]);
    await user.click(within(question).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(line(3)).toHaveTextContent('Restored from version 1'));
    expect(server.sent('POST /attachments/a1/versions/1/restore')).toEqual([{ note: 'Restored from version 1', expectedFileId: 'f2' }]);
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', mark(3))).toBeInTheDocument();
  });

  it('a restore that brings an older file name back renames the title, and a renamed row keeps its own name', async () => {
    const user = await mount(2, (s) => {
      s.versions[0].fileName = 'draft.pdf';
      // The row was renamed after version 2, whose own name stayed as uploaded.
      s.versions[1].fileName = 'as uploaded.pdf';
      const { rows } = s;
      s.rows = () => rows.call(s).map((row) => (s.versions.length === 2 ? { ...row, file_name: 'contract.pdf' } : row));
    });
    const dialog = await openHistory(user);
    expect(dialog).toHaveAccessibleDescription('contract.pdf');
    await pickRestore(user);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(dialog).toHaveAccessibleDescription('draft.pdf'));
  });

  it('a restore somebody else got ahead of changes nothing, says so and shows the new list', async () => {
    const user = await mount(2);
    const dialog = await openHistory(user);
    server.add({ fileId: 'theirs', fileName: 'contract.pdf', uploadedBy: 'u3', note: null });
    await pickRestore(user);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('nothing was restored'));
    await waitFor(() => expect(line(3)).toHaveTextContent('Current'));
    expect(server.versions).toHaveLength(3);
  });

  it('a history that cannot be read says so and can be asked again', async () => {
    const user = await mount(2, (s) => {
      s.refuse['GET /attachments/a1/versions'] = { status: 503, code: 'SERVICE_UNAVAILABLE' };
    });
    await choose(user, 'Version history');
    const dialog = await screen.findByTestId('attachment-version-history');
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('could not be loaded'));
    server.refuse = {};
    await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(line(2)).toBeInTheDocument());
  });

  it('a new version from the history is uploaded over the newest one it showed', async () => {
    const user = await mount(1);
    server.add({ fileId: 'theirs', fileName: 'contract.pdf', uploadedBy: 'u3', note: null });
    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: 'Upload new version' }));
    pickVersion(pdf());
    await user.click(within(await screen.findByTestId('attachment-version-upload')).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('button', mark(3))).toBeInTheDocument();
    expect(screen.queryByTestId('attachment-version-history')).toBeNull();
  });
});

describe('RecordAttachmentsPanel — who is offered what', () => {
  it('a reader who may not attach sees the history, and no upload or restore', async () => {
    state.create = false;
    const user = await mount(2);
    await openMenu(user);
    expect(screen.queryByRole('menuitem', { name: 'Upload new version' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Version history' }));
    const dialog = await screen.findByTestId('attachment-version-history');
    await waitFor(() => expect(line(1)).toBeInTheDocument());
    expect(within(dialog).queryByRole('button', { name: /Restore|Upload|More for Version/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Download version 1' })).toBeInTheDocument();
  });

  it('a design surface uploads and restores nothing', async () => {
    const user = await mount(2, undefined, true);
    await openMenu(user);
    expect(screen.queryByRole('menuitem', { name: 'Upload new version' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Version history' }));
    await waitFor(() => expect(line(1)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Restore|Upload|More for Version/ })).toBeNull();
  });

  it('who may only view downloads no version but their own, on one question', async () => {
    state.restricted = true;
    const user = await mount(3, (s) => {
      s.versions[1]!.uploadedBy = 'u1';
      s.servedFiles = ['f2'];
    });
    await waitFor(() => expect(server.calls).toHaveLength(1));
    server.calls = [];
    const dialog = await openHistory(user);
    expect(within(dialog).getAllByRole('button', { name: /^Download/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Download version 2']);
    expect(server.calls.filter((c) => c.call.includes('/storage/files/'))).toHaveLength(1);
  });

  it('a restored version is its file\'s uploader\'s, not the restorer\'s', async () => {
    state.restricted = true;
    const user = await mount(3, (s) => {
      // The reader added version 1; somebody else restored it as version 3.
      s.versions[0]!.uploadedBy = 'u1';
      Object.assign(s.versions[2]!, { fileId: 'f1', uploadedBy: 'u3' });
      s.servedFiles = ['f1'];
    });
    const downloads = (dialog: HTMLElement) =>
      within(dialog).queryAllByRole('button', { name: /^Download/ }).map((b) => b.getAttribute('aria-label'));
    const dialog = await openHistory(user);
    expect(downloads(dialog)).toEqual(['Download version 3', 'Download version 1']);
  });

  it('restoring somebody else\'s version does not make its file the reader\'s', async () => {
    state.restricted = true;
    const user = await mount(3, (s) => {
      Object.assign(s.versions[2]!, { fileId: 'f1', uploadedBy: 'u1' });
      s.servedFiles = [];
    });
    const dialog = await openHistory(user);
    expect(within(dialog).queryByRole('button', { name: /^Download/ })).toBeNull();
  });
});

describe('RecordAttachmentsPanel — a file dropped on an open dialog', () => {
  const dropOn = (element: HTMLElement, ...files: File[]) => fireEvent.drop(element, { dataTransfer: { files, types: ['Files'] } });

  it('is the new version\'s file on "Upload new version", and is not uploaded behind it', async () => {
    const user = await mount(1);
    await choose(user, 'Upload new version');
    pickVersion(pdf('first.pdf'));
    const dialog = await screen.findByTestId('attachment-version-upload');
    dropOn(dialog, pdf('dropped.pdf'));
    expect(await within(dialog).findByText('dropped.pdf')).toBeInTheDocument();
    expect(server.calls).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('button', mark(2))).toBeInTheDocument();
    expect(server.sent('BYTES')).toHaveLength(1);
  });

  it('does nothing on the history, and does not replace the files being asked about', async () => {
    const user = await mount(2);
    const history = await openHistory(user);
    server.calls = [];
    dropOn(history, pdf('other.pdf'));
    await user.keyboard('{Escape}');
    dropOn(screen.getByTestId('record-attachments-panel'), pdf());
    const question = await screen.findByTestId('attachment-same-name');
    dropOn(question, pdf('other.pdf'));
    expect(question).toBeInTheDocument();
    expect(question).toHaveTextContent('contract.pdf');
    expect(server.calls).toEqual([]);
  });
});

describe('RecordAttachmentsPanel — a file named like a listed attachment', () => {
  const drop = (...files: File[]) =>
    fireEvent.drop(screen.getByTestId('record-attachments-panel'), { dataTransfer: { files, types: ['Files'] } });

  it('asks, and keeps both unless told otherwise', async () => {
    const user = await mount(1);
    drop(pdf(), pdf('other.pdf'));
    const dialog = await screen.findByTestId('attachment-same-name');
    expect(dialog).toHaveTextContent('1 file has the same name as an attachment');
    expect(server.calls).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(server.sent('POST /storage/upload/complete')).toHaveLength(2));
    for (const body of server.sent('POST /storage/upload/complete')) {
      expect(body.attachTo).toEqual({ parentObject: 'crm_deal', parentId: 'r1' });
      expect(body).not.toHaveProperty('newVersionOf');
    }
  });

  it('a choice is one file\'s: the other match stays an attachment of its own', async () => {
    const user = await mount(1, (s) => s.others.push({ id: 'b1', file_id: 'g1', file_name: 'list.pdf' }));
    drop(pdf(), pdf('list.pdf'));
    const dialog = await screen.findByTestId('attachment-same-name');
    const contract = within(dialog).getByRole('radiogroup', { name: 'contract.pdf' });
    await user.click(within(contract).getByRole('radio', { name: /Upload as a new version/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(server.sent('POST /storage/upload/complete')).toHaveLength(2));
    const versions = server.sent('POST /storage/upload/complete').filter((body) => body.newVersionOf);
    expect(versions.map((body) => body.newVersionOf)).toEqual([{ attachmentId: 'a1', expectedFileId: 'f1' }]);
  });

  it('closing it uploads nothing, and an unlike name is not asked about', async () => {
    const user = await mount(1);
    drop(pdf(), pdf('other.pdf'));
    await user.click(within(await screen.findByTestId('attachment-same-name')).getByRole('button', { name: 'Cancel' }));
    expect(server.calls).toEqual([]);
    drop(pdf('other.pdf'));
    await waitFor(() => expect(server.sent('POST /storage/upload/complete')).toHaveLength(1));
    expect(screen.queryByTestId('attachment-same-name')).toBeNull();
  });
});
