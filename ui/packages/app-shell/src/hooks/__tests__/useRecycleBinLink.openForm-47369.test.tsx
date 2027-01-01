// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The delete toast's Recycle bin button over an open form (objectstack#47369).
 *
 * A toast is drawn above a form dialog and outlives the page that raised it, so
 * it can be pressed while an edit dialog holds typed input. The form dialogs
 * register nothing with the shell's leave guard; the button asks all the same.
 *
 * Real throughout: the hook under a real router, permissions provider and
 * `I18nProvider`, and `@object-ui/plugin-form`'s own ModalForm and DrawerForm.
 * `window.confirm` is the one stand-in.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import type { ComponentType } from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm, DrawerForm } from '@object-ui/plugin-form';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { useRecycleBinLink } from '../useRecycleBinLink';

const QUESTION = (builtInLocales.en as unknown as { form: { unsavedChanges: string } }).form.unsavedChanges;
const PAGE = '/apps/crm/crm_product/record/p1';
const BIN = '/apps/setup/component/data/recycle-bin?object=crm_product';

const PERMISSIONS = {
  systemPermissions: ['setup.access'],
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  positions: [],
  permissionSets: [],
  objects: { crm_product: { allowRead: true, allowDelete: true, manageRecycleBin: true } },
  fields: {},
  hasAnyQueue: false,
  objectsUsingQueues: [],
} as MePermissionsResponse;

const dataSource = {
  getObjectSchema: async () => ({ name: 'crm_product', fields: { name: { type: 'text', label: 'Name' } } }),
  create: vi.fn(),
  update: vi.fn(),
  findOne: vi.fn(),
};

function ToastButton() {
  const open = useRecycleBinLink('crm_product');
  const { pathname, search } = useLocation();
  return (
    <>
      <button data-testid="bin" onClick={open} />
      <output data-testid="address">{pathname + search}</output>
    </>
  );
}

const FORMS = { modal: ModalForm, drawer: DrawerForm } as Record<'modal' | 'drawer', ComponentType<any>>;

function mount(form?: keyof typeof FORMS) {
  const Form = form ? FORMS[form] : undefined;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MePermissionsProvider initialPermissions={PERMISSIONS}>
        <MemoryRouter initialEntries={[PAGE]}>
          <ToastButton />
          {Form ? (
            <Form
              schema={{ objectName: 'crm_product', mode: 'create', open: true, onOpenChange: vi.fn() }}
              dataSource={dataSource}
            />
          ) : null}
        </MemoryRouter>
      </MePermissionsProvider>
    </I18nProvider>,
  );
}

const nameInput = () =>
  waitFor(() => {
    const input = document.querySelector<HTMLInputElement>('input[name="name"]');
    if (!input) throw new Error('the form has not drawn its field yet');
    return input;
  });

function answer(yes: boolean) {
  const confirm = vi.fn((_question?: string) => yes);
  vi.stubGlobal('confirm', confirm);
  return confirm;
}

const press = () => fireEvent.click(screen.getByTestId('bin'));

beforeAll(() => registerAllFields());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(['modal', 'drawer'] as const)('over an open %s form', (form) => {
  it('asks once input was typed; staying keeps the page and the input, leaving opens the bin', async () => {
    mount(form);
    const input = await nameInput();
    fireEvent.change(input, { target: { value: 'Typed' } });

    const confirm = answer(false);
    await waitFor(() => {
      press();
      expect(confirm).toHaveBeenCalledWith(QUESTION);
    });
    expect(screen.getByTestId('address')).toHaveTextContent(PAGE);
    expect(input).toHaveValue('Typed');

    const agreed = answer(true);
    press();
    expect(agreed).toHaveBeenCalledOnce();
    expect(screen.getByTestId('address')).toHaveTextContent(BIN);
  });

  it('CONTROL: with nothing typed it opens the bin and asks nothing', async () => {
    mount(form);
    await nameInput();
    const confirm = answer(false);
    press();
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('address')).toHaveTextContent(BIN);
  });
});

describe('over a page that registered its unsaved edits', () => {
  it('asks the page\'s own question, once', () => {
    mount();
    const release = registerUnsavedEdits('Leave the half-edited page?');
    try {
      const confirm = answer(true);
      press();
      expect(confirm).toHaveBeenCalledExactlyOnceWith('Leave the half-edited page?');
      expect(screen.getByTestId('address')).toHaveTextContent(BIN);
    } finally {
      release();
    }
  });

  it('asks nothing when the page keeps its edits at the bin\'s address', () => {
    mount();
    const keeps = vi.fn((url: URL) => url.pathname + url.search === BIN);
    const release = registerUnsavedEdits('Leave the half-edited page?', { keeps });
    try {
      const confirm = answer(false);
      press();
      expect(keeps).toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(screen.getByTestId('address')).toHaveTextContent(BIN);
    } finally {
      release();
    }
  });
});
