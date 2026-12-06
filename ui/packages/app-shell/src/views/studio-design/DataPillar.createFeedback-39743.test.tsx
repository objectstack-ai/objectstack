// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39743 — a record created from Studio's Records grid says what it
 * wrote (`ux-conventions.write-feedback`): `Task "Quarterly review" created`,
 * the message the console's record dialogs give, through the ONE shared
 * builder (`recordSaveMessage` in `@object-ui/i18n`).
 *
 * The grid's Add record opens the plugin ObjectView's own create form (the
 * `renderListView` slot forwards its `handleCreate` as `onAddRecord`), so the
 * save is answered where that form's success lands — plugin-view's
 * `handleFormSuccess`. This file drives the Studio slot for real: the plugin
 * ObjectView with the object-view node DataPillar mounts and
 * `renderStudioGridList` as its list.
 *
 * The console list does not reach that form: its `renderListView` hands
 * ListView its own `createRecord` (`objectViewListRenderer.tsx`), whose save
 * `AppContent` toasts once. The last case pins that a host-owned create path
 * through the same plugin ObjectView is not toasted a second time.
 *
 * Direction, written before the run: on main every "toasts" row is RED (the
 * create lands, no toast is raised); the host-owned row is GREEN on both sides.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent, act, screen } from '@testing-library/react';
import * as React from 'react';

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  return { ...actual, toast: { ...actual.toast, success: toastSuccess, warning: vi.fn(), error: vi.fn() } };
});

// The CEL authoring the Records tab reaches loads this lazily; pay it at collection.
import '@objectstack/lint';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ObjectView as PluginObjectView } from '@object-ui/plugin-view';
import { ListView } from '@object-ui/plugin-list';
import { renderStudioGridList } from './DataPillar';

registerAllFields();

const TASK = {
  name: 'showcase_task',
  label: 'Task',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
  },
};

const COLUMNS = ['name', 'status'];

function makeDS() {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'n1', ...d })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => TASK),
  } as any;
}

/** The object-view node DataPillar mounts for the Records tab. */
const STUDIO_NODE = {
  type: 'object-view',
  objectName: 'showcase_task',
  showCreate: false,
  table: { fields: COLUMNS },
} as never;

function mount(lang: string, ds: any, renderListView = renderStudioGridList) {
  return render(
    <I18nProvider config={{ defaultLanguage: lang, detectBrowserLanguage: false }} persistLanguage={false}>
      <PluginObjectView schema={STUDIO_NODE} dataSource={ds} renderListView={renderListView as never} />
    </I18nProvider>,
  );
}

async function createFromGrid(name: string) {
  const add = await screen.findByTestId('add-record-button');
  await act(async () => {
    fireEvent.click(add);
  });
  const el = await waitFor(() => {
    const found = document.body.querySelector('input[name="name"]') as HTMLInputElement | null;
    if (!found) throw new Error('create form not ready');
    return found;
  }, { timeout: 4000 });
  await act(async () => {
    fireEvent.change(el, { target: { value: name } });
  });
  await act(async () => {
    fireEvent.submit(el.closest('form') as HTMLFormElement);
  });
}

beforeEach(() => toastSuccess.mockClear());
afterEach(cleanup);

describe('Studio Records grid — creating a record names it in a toast (objectstack#39743)', () => {
  it.each([
    ['en', 'Task "Quarterly review" created'],
    ['zh-CN', 'Task“Quarterly review”已创建'],
  ])('%s: the create toasts the record-named message once', async (lang, expected) => {
    const ds = makeDS();
    mount(lang, ds);
    await createFromGrid('Quarterly review');

    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expected));
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it('a host that owns its create (the console list) is not toasted by the plugin ObjectView', async () => {
    const ds = makeDS();
    const hostCreate = vi.fn();
    // The console's shape: ListView's Add record calls the HOST's create, not
    // the slot's `onAddRecord` — the host's own form saves and toasts.
    const consoleLike = (props: { schema: Record<string, unknown>; dataSource: unknown }) => (
      <ListView
        schema={{ ...props.schema, viewType: 'grid', addRecord: { enabled: true } } as never}
        dataSource={props.dataSource as never}
        onAddRecord={hostCreate}
      />
    );
    mount('en', ds, consoleLike as never);
    const add = await screen.findByTestId('add-record-button');
    await act(async () => {
      fireEvent.click(add);
    });

    expect(hostCreate).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('input[name="name"]')).toBeNull();
    expect(ds.create).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
