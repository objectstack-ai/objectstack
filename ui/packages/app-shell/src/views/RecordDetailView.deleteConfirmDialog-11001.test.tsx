/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11001 — the record page's Delete asks through the console's own
 * confirm dialog, never the browser's native `window.confirm`.
 *
 * The header's `sys_delete` overflow item used to call `window.confirm(msg)`.
 * The list view's delete asks the same kind of question through the in-app
 * `ActionConfirmDialog` (the action runner hands its question to the confirm
 * handler, which opens that dialog), and so does every other destructive
 * action in the console. The native box cannot be themed, and headless
 * automation dismisses it, so the button reads as dead in any test that does
 * not register a dialog handler.
 *
 * ## What makes these pins discriminating
 *
 * - `ActionConfirmDialog` is the REAL component here, not a double: the
 *   subject is that the dialog a user sees opens, so the assertions read the
 *   rendered `alertdialog` and press its own buttons.
 * - `window.confirm` is installed as a spy that ANSWERS YES. Against the
 *   native-box code that answer deletes at once with no dialog, so "the dialog
 *   is open and nothing is deleted yet" is red there, not vacuously green.
 * - The strings are read from the packs by KEY, not written out: the pin is
 *   that the dialog carries the list's delete copy (objectui#11695 — one
 *   shared `recordDelete.confirmCopy`): a title naming this record and its
 *   object, the list's question, and the destructive Delete confirm (the
 *   same ones the list view's delete shows), not what those keys say today.
 *   It is pinned in `en` and in `zh`.
 * - Cancel is judged on three observables — no delete call, no success toast,
 *   and the router location unchanged — because "nothing happened" is also
 *   what a click that never reached the handler looks like; the confirm case
 *   beside it, on the same mount shape, is what shows the click does reach it.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { builtInLocales } from '@object-ui/i18n/locales';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

// Orthogonal chrome. `ActionConfirmDialog` is deliberately NOT doubled — it is
// the subject.
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { toast } from 'sonner';
import { I18nProvider, interpolateNames } from '@object-ui/i18n';
import '@objectstack/formula/eval-permissions';
import { MetadataCtx, subscribeDataChanges, useMutationInvalidationBridge } from '@object-ui/react';
import { REMEMBERED_PAGE_STATE } from '../components/RememberedPageFallback';
import { RecordDetailView } from './RecordDetailView';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

const OBJECT_NAME = 'crm_call';
const RECORD_ID = 'rec-call-1';
const START_PATH = `/apps/crm/${OBJECT_NAME}/${RECORD_ID}`;

type Pack = {
  detail: { delete: string; moreActions: string };
  objectActions: {
    deleteConfirm: string;
    deleteConfirmQuestion: string;
    deleteConfirmTitle: string;
    deleteConfirmButton: string;
    deletedNamed: string;
    movedToRecycleBinNamed: string;
    recycleBin: string;
    deleteSuccess: string;
  };
  console: { objectView: { bulkDeleteConfirm: string } };
  actionConfirm: { title: string; confirm: string; cancel: string };
};
/** The packs, read by key — see the header on why nothing is written out. */
const EN = builtInLocales.en as unknown as Pack;
const ZH = builtInLocales['zh-Hans'] as unknown as Pack;

const fill = (template: string, vars: Record<string, string>) =>
  interpolateNames(template, vars);

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Call',
    // The permissive bucket: edit + delete both default open, so the header
    // offers Delete without any further declaration.
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
  },
];

const METADATA = {
  objects: OBJECTS,
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as any;

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Intro call' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/** Where the router is — the observable for "the page was left alone". */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="router-location">{location.pathname}</output>;
}

function currentPath(): string {
  return screen.getByTestId('router-location').textContent ?? '';
}

/**
 * A data source that emits the mutation events a real adapter emits after
 * each successful write (`MutationEvent`), bridged onto the invalidation bus
 * as the console bridges it, so a write re-reads the record as it does there.
 */
function makeEmittingDataSource() {
  const listeners = new Set<(event: Record<string, unknown>) => void>();
  const emit = (event: Record<string, unknown>) => listeners.forEach((listener) => listener(event));
  const dataSource = makeDataSource();
  dataSource.onMutation = (callback: (event: Record<string, unknown>) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  };
  dataSource.delete = vi.fn(async (resource: string, id: string) => {
    emit({ type: 'delete', resource, id: String(id) });
    return true;
  });
  dataSource.emit = emit;
  return dataSource;
}

function MutationBridge({ dataSource }: { dataSource: unknown }) {
  useMutationInvalidationBridge(dataSource);
  return null;
}

/** Mount the real record page and wait for its header toolbar. */
async function mountRecordPage(language: 'en' | 'zh' = 'en', dataSource = makeDataSource(), state?: object) {
  // Under a real `I18nProvider`, as the console mounts it: the dialog's own
  // title and buttons are pack keys with no inline default, so without a
  // provider they would render as the bare key names.
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[{ pathname: START_PATH, state }]}>
        <MetadataCtx.Provider value={METADATA}>
          <RecordDetailView
            dataSource={dataSource}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={OBJECT_NAME}
            recordIdOverride={RECORD_ID}
          />
        </MetadataCtx.Provider>
        <LocationProbe />
        <MutationBridge dataSource={dataSource} />
      </MemoryRouter>
    </I18nProvider>,
  );
  await waitFor(() => expect(dataSource.findOne).toHaveBeenCalled());
  await waitFor(() => expect(document.querySelector('[role="toolbar"]')).toBeTruthy());
  return dataSource;
}

/** Open the header's overflow and choose Delete — the user's path to it. */
async function chooseHeaderDelete(pack: Pack = EN) {
  const trigger = screen.getByRole('button', { name: pack.detail.moreActions });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
  const item = screen
    .getAllByRole('menuitem')
    .find((el) => (el.textContent ?? '').trim() === pack.detail.delete);
  expect(item).toBeTruthy();
  fireEvent.click(item!);
}

let nativeConfirm: ReturnType<typeof vi.fn>;
/** The window's own `confirm` slot as it was, so the file hands it back. */
let ownConfirmBefore: PropertyDescriptor | undefined;

beforeEach(() => {
  cleanup();
  // A spy that answers YES: the native-box code would delete on the spot.
  ownConfirmBefore = Object.getOwnPropertyDescriptor(window, 'confirm');
  nativeConfirm = vi.fn(() => true);
  Object.defineProperty(window, 'confirm', { value: nativeConfirm, configurable: true, writable: true });
  // Unrelated chrome (approvals, favourites, the record-explain probe) reaches
  // for the platform API; answer locally so the record read is the only
  // asynchrony before the header renders.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  if (ownConfirmBefore) Object.defineProperty(window, 'confirm', ownConfirmBefore);
  else Reflect.deleteProperty(window, 'confirm');
  // The page goes first: it may still ask the server after the case's last line.
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('record page Delete asks through the in-app confirm dialog (objectui#11001)', () => {
  it('opens the in-app dialog with the record page question, never the native box', async () => {
    const dataSource = await mountRecordPage();
    await chooseHeaderDelete();

    const dialog = await screen.findByRole('alertdialog');
    // objectui#11695 — the list's copy: the title names this record and its
    // object, the body is the list's question, the confirm is a destructive
    // Delete (never the generic "Confirm Action" / "Continue").
    expect(within(dialog).getByRole('heading')).toHaveTextContent(
      fill(EN.objectActions.deleteConfirmTitle, { label: 'Call', name: 'Intro call' }),
    );
    expect(within(dialog).getByText(EN.objectActions.deleteConfirmQuestion)).toBeInTheDocument();
    // objectstack#30239 — a business record enters the recycle bin, so the
    // question no longer says the delete is permanent (the #27823 sentence
    // stays on platform objects only).
    const permanent = EN.console.objectView.bulkDeleteConfirm.split('? ').pop()!;
    expect(permanent).toBe('This cannot be undone.');
    expect(dialog.textContent).not.toContain(permanent);
    const confirm = within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton });
    expect(confirm.className).toContain('bg-destructive');
    expect(within(dialog).queryByRole('button', { name: EN.actionConfirm.confirm })).toBeNull();
    expect(within(dialog).getByRole('button', { name: EN.actionConfirm.cancel })).toBeInTheDocument();

    expect(nativeConfirm).not.toHaveBeenCalled();
    // Nothing is deleted while the question is still open.
    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(currentPath()).toBe(START_PATH);
  });

  it('confirming in the dialog runs the existing delete path', async () => {
    const dataSource = await mountRecordPage();
    await chooseHeaderDelete();

    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));

    await waitFor(() => expect(dataSource.delete).toHaveBeenCalledTimes(1));
    expect(dataSource.delete).toHaveBeenCalledWith(OBJECT_NAME, RECORD_ID, { onRecycleBinEntry: expect.any(Function) });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    // objectstack-ai/objectstack#27823 — the toast names the deleted record the
    // way the confirm title did, not a generic "Record deleted".
    expect(toast.success).toHaveBeenCalledWith(
      fill(EN.objectActions.deletedNamed, { label: 'Call', name: 'Intro call' }),
    );
    // …and leaves the deleted record's page for the object's list.
    await waitFor(() => expect(currentPath()).toBe(`/${OBJECT_NAME}`));
    expect(nativeConfirm).not.toHaveBeenCalled();
  });

  it('cancelling in the dialog deletes nothing and leaves the record page where it was', async () => {
    const dataSource = await mountRecordPage();
    await chooseHeaderDelete();

    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.actionConfirm.cancel }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // Let any continuation the cancel could have scheduled run before judging.
    await act(async () => {
      await Promise.resolve();
    });
    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(currentPath()).toBe(START_PATH);
    expect(nativeConfirm).not.toHaveBeenCalled();
  });
});

// objectstack#46108 — the page raises this refusal itself, outside the action
// runner, and it stays as the runner's do.
describe('record page Delete refused stays on screen (objectstack#46108)', () => {
  const confirmDelete = async () => {
    await chooseHeaderDelete();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));
  };

  it('has no end of its own, and leaves when the delete runs again', async () => {
    vi.mocked(toast.error).mockReturnValueOnce('refusal-1');
    const dataSource = makeDataSource();
    dataSource.delete = vi.fn(async () => ({})).mockRejectedValueOnce(new Error('This call is locked.'));
    await mountRecordPage('en', dataSource);

    await confirmDelete();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This call is locked.', { duration: Infinity }));
    expect(currentPath()).toBe(START_PATH);
    expect(toast.dismiss).not.toHaveBeenCalled();

    // The refusal outlives the page: it is closed on the next visit too.
    cleanup();
    await mountRecordPage('en', dataSource);
    await confirmDelete();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.dismiss).toHaveBeenCalledWith('refusal-1');
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('a crash the server withheld reads the shared sentence, not the fixed phrase (objectstack#46557)', async () => {
    const dataSource = makeDataSource();
    dataSource.delete = vi.fn().mockRejectedValue(
      Object.assign(new Error('Internal server error'), { httpStatus: 500, code: 'INTERNAL_ERROR' }),
    );
    await mountRecordPage('en', dataSource);

    await confirmDelete();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('because of an error on the server'),
      { duration: Infinity },
    ));
    expect(currentPath()).toBe(START_PATH);
  });
});

describe('record page Delete names the record in zh too (objectui#11695)', () => {
  it('a zh session shows the zh title naming the record and the zh destructive Delete', async () => {
    const dataSource = await mountRecordPage('zh');
    await chooseHeaderDelete(ZH);

    const dialog = await screen.findByRole('alertdialog');
    const title = fill(ZH.objectActions.deleteConfirmTitle, { label: 'Call', name: 'Intro call' });
    // The zh template is not the en one, so this reads the zh pack, not a fallback.
    expect(title).not.toBe(fill(EN.objectActions.deleteConfirmTitle, { label: 'Call', name: 'Intro call' }));
    expect(within(dialog).getByRole('heading')).toHaveTextContent(title);
    expect(within(dialog).getByText(ZH.objectActions.deleteConfirmQuestion)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: ZH.objectActions.deleteConfirmButton });
    expect(confirm.className).toContain('bg-destructive');

    fireEvent.click(confirm);
    await waitFor(() => expect(dataSource.delete).toHaveBeenCalledWith(OBJECT_NAME, RECORD_ID, { onRecycleBinEntry: expect.any(Function) }));
  });
});

// The delete's own mutation event invalidates the record on the bus in the
// same dispatch that the page's navigation starts from, and the navigation is
// a transition: the record page used to re-read the deleted record (the
// record page payload, its field access, its approval lock) before leaving,
// each answered 404. A deleted record is not read again; any other write to
// it still re-reads it in place.
describe('record page Delete never re-reads the deleted record', () => {
  it('confirming Delete leaves for the list with no read of the deleted record', async () => {
    const dataSource = await mountRecordPage('en', makeEmittingDataSource());
    const readsBefore = dataSource.findOne.mock.calls.length;
    await chooseHeaderDelete();

    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));

    await waitFor(() => expect(dataSource.delete).toHaveBeenCalledWith(OBJECT_NAME, RECORD_ID, { onRecycleBinEntry: expect.any(Function) }));
    await waitFor(() => expect(currentPath()).toBe(`/${OBJECT_NAME}`));
    await act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dataSource.findOne.mock.calls.length).toBe(readsBefore);
  });

  it('leaves for the list, also when the record was opened as the last page of its app (objectstack#46560)', async () => {
    const dataSource = makeEmittingDataSource();
    await mountRecordPage('en', dataSource, { [REMEMBERED_PAGE_STATE]: '/apps/crm' });
    const visited: string[] = [];
    const probe = new MutationObserver(() => visited.push(currentPath()));
    probe.observe(document.body, { subtree: true, childList: true, characterData: true });
    await chooseHeaderDelete();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));

    await waitFor(() => expect(currentPath()).toBe(`/${OBJECT_NAME}`));
    probe.disconnect();
    expect(visited).not.toContain('/apps/crm');
  });

  it('CONTROL: an update of the record still re-reads it in place', async () => {
    const dataSource = await mountRecordPage('en', makeEmittingDataSource());
    const readsBefore = dataSource.findOne.mock.calls.length;

    act(() => {
      dataSource.emit({ type: 'update', resource: OBJECT_NAME, id: RECORD_ID, record: { id: RECORD_ID, name: 'Renamed call' } });
    });

    await waitFor(() => expect(dataSource.findOne.mock.calls.length).toBeGreaterThan(readsBefore));
    expect(currentPath()).toBe(START_PATH);
  });
});

/**
 * objectstack#39439 item 11 — the record page's own delete call asks for the
 * recycle-bin entry id whoever deletes, and the toast says the record went to
 * the recycle bin when the answer carries one. This caller cannot restore (the
 * data source offers no restore), so no Undo rides on it; an answer with no
 * entry keeps today's toast byte for byte.
 */
describe('record page Delete says the record went to the recycle bin (objectstack#39439)', () => {
  const ASK = { onRecycleBinEntry: expect.any(Function) };
  async function deleteFromHeader(dataSource: ReturnType<typeof makeDataSource>) {
    await mountRecordPage('en', dataSource);
    await chooseHeaderDelete();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  }

  it('an answer with an entry reads the recycle-bin sentence, with no Undo for a caller who cannot restore', async () => {
    const dataSource = makeDataSource();
    dataSource.delete = vi.fn(async (_r: string, _id: string, o?: { onRecycleBinEntry?: (id: string) => void }) => {
      o?.onRecycleBinEntry?.('rb1');
      return true;
    });
    await deleteFromHeader(dataSource);
    expect(dataSource.delete.mock.calls).toEqual([[OBJECT_NAME, RECORD_ID, ASK]]);
    expect((toast.success as any).mock.calls[0]).toEqual([
      fill(EN.objectActions.movedToRecycleBinNamed, { label: 'Call', name: 'Intro call' }),
    ]);
  });

  it('CONTROL: an answer with no entry keeps today\'s toast byte for byte', async () => {
    const dataSource = makeDataSource();
    await deleteFromHeader(dataSource);
    expect(dataSource.delete.mock.calls).toEqual([[OBJECT_NAME, RECORD_ID, ASK]]);
    expect((toast.success as any).mock.calls[0]).toEqual([
      fill(EN.objectActions.deletedNamed, { label: 'Call', name: 'Intro call' }),
    ]);
  });
});

// ── objectstack#40996 — a member deletes their own task through the door ────

/**
 * objectstack#40996 — a member holds no `delete` grant on `sys_task` (the
 * every-member set carries none, ADR-0090 D5), so the record page offered them
 * no Delete at all on a task they wrote. Through the owner's delete door it
 * offers Delete on the member's OWN task, asks the same question, and removes
 * the task through `client.work.tasks.delete`, never the data door.
 *
 * - The owner (`owner_id` = the signed-in user `u1`, the auth mock's user):
 *   Delete is offered, the dialog says the delete is permanent, and confirming
 *   calls the door with the record id — `dataSource.delete` never runs.
 * - Another member's task (`owner_id` = `u2`): no Delete.
 * - CONTROL: a caller WITH the delete grant on `sys_task` deletes through the
 *   data door as before, and so does a member on an object with no door
 *   (`crm_call`) — the door is never called.
 */
describe('record page Delete on a task the member owns goes through the owner door (objectstack#40996)', () => {
  const TASK = 'sys_task';
  const TASK_ID = 'task-1';
  const TASK_OBJECTS = [
    {
      name: TASK,
      label: 'Task',
      fields: {
        id: { type: 'text', label: 'Id' },
        title: { type: 'text', label: 'Title' },
        owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
      },
      nameField: 'title',
    },
  ];
  const GRANTS = { allowRead: true, allowCreate: true, allowEdit: true };

  function member(objects: MePermissionsAuthenticatedResponse['objects']): MePermissionsAuthenticatedResponse {
    return {
      authenticated: true,
      userId: 'u1',
      tenantId: null,
      positions: [],
      hasAnyQueue: false,
      objectsUsingQueues: [],
      permissionSets: [],
      objects,
      fields: {},
    };
  }

  function doorDataSource(row: Record<string, unknown>) {
    const door = vi.fn(async (id: string) => ({ id, deleted: true }));
    const dataSource = {
      ...makeDataSource(),
      findOne: vi.fn(async () => ({ ...row })),
      getClient: () => ({ work: { tasks: { delete: door }, notes: { delete: vi.fn() } } }),
    } as any;
    return { dataSource, door };
  }

  async function mountAs(
    perms: MePermissionsAuthenticatedResponse,
    dataSource: any,
    objectName: string,
    recordId: string,
    objects: unknown[],
  ) {
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/crm/${objectName}/${recordId}`]}>
          <MetadataCtx.Provider value={{ ...METADATA, objects }}>
            <MePermissionsProvider initialPermissions={perms}>
              <RecordDetailView
                dataSource={dataSource}
                objects={objects as any}
                onEdit={() => {}}
                objectNameOverride={objectName}
                recordIdOverride={recordId}
              />
            </MePermissionsProvider>
          </MetadataCtx.Provider>
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>,
    );
    await waitFor(() => expect(dataSource.findOne).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('[role="toolbar"]')).toBeTruthy());
    // Let the record and the grants settle before the menu is read.
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function overflowItems(): Promise<string[]> {
    const trigger = screen.getByRole('button', { name: EN.detail.moreActions });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
    return screen.getAllByRole('menuitem').map((el) => (el.textContent ?? '').trim());
  }

  async function confirmDelete() {
    const item = screen.getAllByRole('menuitem').find((el) => (el.textContent ?? '').trim() === EN.detail.delete);
    expect(item).toBeTruthy();
    fireEvent.click(item!);
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));
    return dialog;
  }

  it('the owner is offered Delete, told it is permanent, and the task goes through work.tasks.delete', async () => {
    const { dataSource, door } = doorDataSource({ id: TASK_ID, title: 'Call Ada', owner_id: 'u1' });
    await mountAs(member({ [TASK]: GRANTS }), dataSource, TASK, TASK_ID, TASK_OBJECTS);

    expect(await overflowItems()).toContain(EN.detail.delete);
    const dialog = await confirmDelete();
    // A platform record's delete cannot be undone, and the question says so.
    expect(dialog.textContent).toContain(EN.objectActions.deleteConfirm);

    await waitFor(() => expect(door).toHaveBeenCalledTimes(1));
    expect(door).toHaveBeenCalledWith(TASK_ID);
    expect(dataSource.delete).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(
      fill(EN.objectActions.deletedNamed, { label: 'Task', name: 'Call Ada' }),
    ));
    await waitFor(() => expect(currentPath()).toBe(`/${TASK}`));
  });

  it('the owner column expanded to the user reads as the owner too', async () => {
    const { dataSource } = doorDataSource({ id: TASK_ID, title: 'Call Ada', owner_id: { id: 'u1', name: 'Ada' } });
    await mountAs(member({ [TASK]: GRANTS }), dataSource, TASK, TASK_ID, TASK_OBJECTS);
    expect(await overflowItems()).toContain(EN.detail.delete);
  });

  it("another member's task offers no Delete", async () => {
    const { dataSource, door } = doorDataSource({ id: TASK_ID, title: 'Call Ada', owner_id: 'u2' });
    await mountAs(member({ [TASK]: GRANTS }), dataSource, TASK, TASK_ID, TASK_OBJECTS);
    expect(await overflowItems()).not.toContain(EN.detail.delete);
    expect(door).not.toHaveBeenCalled();
  });

  it('CONTROL: a caller with the delete grant on sys_task deletes through the data door', async () => {
    const { dataSource, door } = doorDataSource({ id: TASK_ID, title: 'Call Ada', owner_id: 'u2' });
    await mountAs(member({ [TASK]: { ...GRANTS, allowDelete: true } }), dataSource, TASK, TASK_ID, TASK_OBJECTS);
    expect(await overflowItems()).toContain(EN.detail.delete);
    await confirmDelete();
    await waitFor(() => expect(dataSource.delete).toHaveBeenCalledTimes(1));
    expect(dataSource.delete).toHaveBeenCalledWith(TASK, TASK_ID, { onRecycleBinEntry: expect.any(Function) });
    expect(door).not.toHaveBeenCalled();
  });

  it('the toast opens this object\'s recycle bin for its manager who can open Setup, and for nobody else (objectstack#47369)', async () => {
    const deleteAs = async (extra: object, grants: object) => {
      const { dataSource } = doorDataSource({ id: RECORD_ID, name: 'Intro call', owner_id: 'u1' });
      dataSource.delete = vi.fn(async (_r: string, _id: string, o?: { onRecycleBinEntry?: (id: string) => void }) => {
        o?.onRecycleBinEntry?.('rb1');
        return true;
      });
      dataSource.restoreRecycleBinEntry = vi.fn(async () => ({}));
      await mountAs(
        { ...member({ [OBJECT_NAME]: { ...GRANTS, allowDelete: true, ...grants } as never }), ...extra },
        dataSource, OBJECT_NAME, RECORD_ID, OBJECTS,
      );
      await overflowItems();
      await confirmDelete();
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      return (toast.success as any).mock.calls[0][1];
    };
    const setup = { systemPermissions: ['setup.access'] };

    const undoOnly = await deleteAs(setup, { allowRestoreOwnDeleted: true });
    expect(undoOnly.cancel).toBeUndefined();
    expect(undoOnly.action).toBeDefined();
    cleanup();
    vi.mocked(toast.success).mockClear();

    const manager = await deleteAs(setup, { manageRecycleBin: true });
    expect(manager.cancel.label).toBe(EN.objectActions.recycleBin);
    act(() => manager.cancel.onClick());
    await waitFor(() => expect(currentPath()).toContain('/apps/setup/component/data/recycle-bin'));
  });

  it('CONTROL: an object with no owner door keeps the generic delete — offered with the grant, absent without', async () => {
    const callRow = { id: RECORD_ID, name: 'Intro call', owner_id: 'u1' };
    const granted = doorDataSource(callRow);
    await mountAs(member({ [OBJECT_NAME]: { ...GRANTS, allowDelete: true } }), granted.dataSource, OBJECT_NAME, RECORD_ID, OBJECTS);
    expect(await overflowItems()).toContain(EN.detail.delete);
    await confirmDelete();
    await waitFor(() => expect(granted.dataSource.delete).toHaveBeenCalledTimes(1));
    expect(granted.dataSource.delete).toHaveBeenCalledWith(OBJECT_NAME, RECORD_ID, { onRecycleBinEntry: expect.any(Function) });
    expect(granted.door).not.toHaveBeenCalled();
    cleanup();

    const withheld = doorDataSource(callRow);
    await mountAs(member({ [OBJECT_NAME]: GRANTS }), withheld.dataSource, OBJECT_NAME, RECORD_ID, OBJECTS);
    expect(await overflowItems()).not.toContain(EN.detail.delete);
  });

  /**
   * objectstack#40588 (ADR-0148 D2) — `allowDeleteOwn` on a business object:
   * the record's owner is offered Delete and deletes through the data door,
   * with the recycle bin and its Undo; nobody else is.
   */
  describe('on the allowDeleteOwn grant', () => {
    const OWNED: any[] = [{ ...OBJECTS[0], fields: { ...OBJECTS[0].fields, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' } } }];
    const OWN_GRANTS = { ...GRANTS, allowDeleteOwn: true, allowRestoreOwnDeleted: true };
    const rowOf = (owner: unknown) => ({ id: RECORD_ID, name: 'Intro call', owner_id: owner });
    const page = (owner: unknown, dataSource: any = doorDataSource(rowOf(owner)).dataSource, objects = OWNED, grants: object = OWN_GRANTS, recordId = RECORD_ID) =>
      mountAs(member({ [OBJECT_NAME]: grants as never }), dataSource, OBJECT_NAME, recordId, objects);
    /** The server's explain verdict on the record's delete. */
    const explainDelete = (visible: boolean) =>
      vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
        const { operation } = JSON.parse(String(init?.body ?? '{}')) as { operation?: string };
        return new Response(JSON.stringify({ data: [], record: { visible: operation !== 'delete' || visible } }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }));

    /** The operations asked of the explain engine so far. */
    const explained = () =>
      vi.mocked(fetch).mock.calls
        .filter(([url]) => url === '/api/v1/security/explain')
        .map(([, init]) => (JSON.parse(String(init?.body)) as { operation?: string }).operation);

    it('the owner deletes through the data door, and Undo restores the entry it wrote', async () => {
      const { dataSource, door } = doorDataSource(rowOf({ id: 'u1', name: 'Ada' }));
      dataSource.delete = vi.fn(async (_r: string, _id: string, o?: { onRecycleBinEntry?: (id: string) => void }) => {
        o?.onRecycleBinEntry?.('rb1');
        return true;
      });
      const changes: unknown[] = [];
      let stop = () => {};
      dataSource.restoreRecycleBinEntry = vi.fn(async () => {
        stop = subscribeDataChanges((change) => changes.push(change));
        return {};
      });
      await page('u1', dataSource);
      expect(await overflowItems()).toContain(EN.detail.delete);
      const dialog = await confirmDelete();
      expect(dialog.textContent).toContain(EN.objectActions.deleteConfirmQuestion);
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      expect(dataSource.delete).toHaveBeenCalledWith(OBJECT_NAME, RECORD_ID, { onRecycleBinEntry: expect.any(Function) });
      expect(door).not.toHaveBeenCalled();
      const [message, options] = (toast.success as any).mock.calls[0];
      expect(message).toBe(fill(EN.objectActions.movedToRecycleBinNamed, { label: 'Call', name: 'Intro call' }));
      const askedBefore = explained().length;
      options.action.onClick();
      await waitFor(() => expect(dataSource.restoreRecycleBinEntry).toHaveBeenCalledTimes(1));
      expect(dataSource.restoreRecycleBinEntry.mock.calls[0]).toContain('rb1');
      // The verdicts asked while the record was gone are dropped and asked
      // again, so the page comes back with its Edit and Delete.
      await waitFor(() => expect(changes).toContainEqual({ objectName: OBJECT_NAME, recordId: RECORD_ID }));
      await waitFor(() => expect(explained().slice(askedBefore).sort()).toEqual(['delete', 'update']));
      stop();
    });

    it('a record someone else owns, or nobody does, offers no Delete', async () => {
      await page('u2');
      expect(await overflowItems()).not.toContain(EN.detail.delete);
      cleanup();
      await page(null);
      expect(await overflowItems()).not.toContain(EN.detail.delete);
    });

    it("the owner's record the server's verdict refuses offers none", async () => {
      explainDelete(false);
      // Its own record: a verdict is kept per record.
      await page('u1', undefined, undefined, undefined, 'rec-refused');
      expect(await overflowItems()).not.toContain(EN.detail.delete);
    });

    it('CONTROL: the same verdict admitting it offers Delete', async () => {
      explainDelete(true);
      await page('u1', undefined, undefined, undefined, 'rec-admitted');
      expect(await overflowItems()).toContain(EN.detail.delete);
    });

    it('a detail its master controls, and an object with no owner field, offer none', async () => {
      await page('u1', undefined, [{ ...OWNED[0], sharingModel: 'controlled_by_parent' }]);
      expect(await overflowItems()).not.toContain(EN.detail.delete);
      cleanup();
      await page('u1', undefined, OBJECTS as any[]);
      expect(await overflowItems()).not.toContain(EN.detail.delete);
    });

    it("CONTROL: with allowDelete beside it another person's record is offered Delete, as before", async () => {
      await page('u2', undefined, OWNED, { ...OWN_GRANTS, allowDelete: true });
      expect(await overflowItems()).toContain(EN.detail.delete);
    });

    it('a delete the server refuses shows its sentence and leaves the record', async () => {
      const { dataSource } = doorDataSource(rowOf('u1'));
      dataSource.delete = vi.fn(async () => {
        throw Object.assign(new Error('OWN_DELETE_DENIED'), { userMessage: 'This call has lines you may not delete' });
      });
      await page('u1', dataSource);
      await overflowItems();
      await confirmDelete();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This call has lines you may not delete', { duration: Infinity }));
      expect(toast.success).not.toHaveBeenCalled();
      expect(currentPath()).toBe(START_PATH);
    });
  });
});

/**
 * objectstack#45485 — the record page's own delete call shows a refusal in the
 * words the server marked for the user, as the list's Delete does.
 */
describe('record page Delete refused by the server (objectstack#45485)', () => {
  async function refusedWith(refusal: unknown) {
    const dataSource = makeDataSource();
    dataSource.delete = vi.fn(async () => {
      throw refusal;
    });
    await mountRecordPage('en', dataSource);
    await chooseHeaderDelete();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: EN.objectActions.deleteConfirmButton }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();
    expect(currentPath()).toBe(START_PATH);
  }

  it('shows the marked words, not the technical message', async () => {
    await refusedWith(
      Object.assign(new Error('RECORD_CLOSED: crm_call rec-call-1'), { userMessage: 'This call is closed, so it cannot be deleted' }),
    );
    expect(toast.error).toHaveBeenCalledWith('This call is closed, so it cannot be deleted', { duration: Infinity });
  });

  it('CONTROL — a refusal with no marked words keeps its message', async () => {
    await refusedWith(new Error('Cannot delete: referenced by 2 records'));
    expect(toast.error).toHaveBeenCalledWith('Cannot delete: referenced by 2 records', { duration: Infinity });
  });
});
