// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name-only 「新建空白应用」 dialog (ruling record 7902262538, option A):
 * a name, Create, and the app is created and handed back to open. Real
 * subjects: the dialog, the New Package form's id derivation and refusal
 * reader it reuses, and the real locale packs. Stubbed: the transport (one
 * fetch), the app step (`newAppStep`, its own suites pin the draft and
 * publish) and the session's organization.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

const fetchMock = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ activeOrganization: { slug: 'acme' } }),
  createAuthenticatedFetch: () => fetchMock,
}));

const step = vi.hoisted(() => ({
  reserve: vi.fn(),
  create: vi.fn(),
}));
vi.mock('../../views/studio-design/newAppDoor.js', () => ({
  newAppStep: () => step,
}));
vi.mock('../../views/metadata-admin/useMetadata.js', () => ({
  useMetadataClient: () => ({}),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// Pay the source's dynamic imports at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { NewBlankAppDialog, type BlankAppCreated } from '../NewBlankAppDialog';

function reply(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

function renderDialog(language = 'en') {
  const onCreated = vi.fn<(created: BlankAppCreated) => Promise<void>>(async () => {});
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <NewBlankAppDialog open onOpenChange={() => {}} onCreated={onCreated} />
    </I18nProvider>,
  );
  return { onCreated };
}

async function typeAndCreate(name: string) {
  fireEvent.change(await screen.findByTestId('new-blank-app-name'), { target: { value: name } });
  const submit = screen.getByTestId('new-blank-app-submit');
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

beforeEach(() => {
  step.reserve.mockResolvedValue({ name: 'field_service' });
  step.create.mockResolvedValue(undefined);
  fetchMock.mockImplementation(() =>
    reply(201, { success: true, data: { manifest: { id: 'com.acme.field-service', name: 'Field Service' } } }),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the name-only dialog creates the app and hands it back to open', () => {
  it('asks only for a name; Create sends the New Package form’s defaults and opens the app', async () => {
    const { onCreated } = renderDialog();
    // One field, nothing behind an Advanced disclosure.
    expect(await screen.findAllByRole('textbox')).toHaveLength(1);
    await typeAndCreate('Field Service');

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ packageId: 'com.acme.field-service', app: 'field_service' }));
    expect(step.reserve).toHaveBeenCalledWith('field_service');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/api/v1/packages');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      manifest: { id: 'com.acme.field-service', name: 'Field Service', namespace: 'field_service', version: '0.1.0', type: 'app' },
    });
    expect(step.create).toHaveBeenCalledWith('com.acme.field-service', 'field_service', 'Field Service');
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  });

  // objectstack#44777: the host's `onCreated` settles once the app has drawn.
  it('stays busy until the app is open, and says "Created" only then', async () => {
    const { onCreated } = renderDialog();
    let opened: () => void = () => {};
    onCreated.mockImplementation(() => new Promise<void>((resolve) => (opened = resolve)));
    await typeAndCreate('Field Service');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(screen.getByTestId('new-blank-app-submit')).toBeDisabled();
    expect(toast.success).not.toHaveBeenCalled();
    await act(async () => opened());
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('new-blank-app-submit')).toBeEnabled();
  });

  it('a package whose app is refused is handed back without an app, and says why', async () => {
    step.create.mockRejectedValue(new Error('publish refused'));
    const { onCreated } = renderDialog();
    await typeAndCreate('Field Service');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ packageId: 'com.acme.field-service', app: null }));
    expect(String(toast.error.mock.calls[0]?.[0])).toContain('publish refused');
  });
});

describe('a refusal is shown in the dialog, in the reader’s language', () => {
  it('an unmarked 403 says the account cannot build apps, in Chinese for a Chinese reader, never the wire text', async () => {
    fetchMock.mockImplementation(() =>
      reply(403, {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Managing packages requires the `manage_metadata` capability.' },
      }),
    );
    const { onCreated } = renderDialog('zh');
    await typeAndCreate('Field Service');
    const error = await screen.findByTestId('new-blank-app-error');
    expect(error).toHaveTextContent('你的账号还没有构建应用的权限');
    expect(error).not.toHaveTextContent('manage_metadata');
    expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();
    expect(step.create).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('a sentence the producer marked for the end user is shown as written', async () => {
    fetchMock.mockImplementation(() =>
      reply(403, { success: false, error: { code: 'FORBIDDEN', message: 'diag', userMessage: 'Ask your administrator for access.' } }),
    );
    renderDialog();
    await typeAndCreate('Field Service');
    expect(await screen.findByTestId('new-blank-app-error')).toHaveTextContent('Ask your administrator for access.');
  });

  it('an unmarked 409 says the name is taken', async () => {
    fetchMock.mockImplementation(() =>
      reply(409, { success: false, error: { code: 'CONFLICT', message: 'Package com.acme.field-service already exists' } }),
    );
    renderDialog();
    await typeAndCreate('Field Service');
    expect(await screen.findByTestId('new-blank-app-error')).toHaveTextContent('This name is already taken');
  });

  // objectstack#44947 — the server answers a package whose namespace another
  // package already holds with `422 NAMESPACE_CONFLICT`, not `409`: the same
  // fact for the person (the name is taken), in their language, never the
  // server's English diagnostic.
  it.each([
    ['en', 'This name is already taken'],
    ['zh', '这个名称已被使用'],
  ])('%s: an unmarked 422 NAMESPACE_CONFLICT says the name is taken, never the wire text', async (language, sentence) => {
    fetchMock.mockImplementation(() =>
      reply(422, {
        success: false,
        error: {
          code: 'NAMESPACE_CONFLICT',
          message: 'Namespace conflict: namespace "field_service" is already owned by package "com.other.field-service".',
        },
      }),
    );
    const { onCreated } = renderDialog(language);
    await typeAndCreate('Field Service');
    const error = await screen.findByTestId('new-blank-app-error');
    expect(error).toHaveTextContent(sentence);
    expect(error).not.toHaveTextContent('Namespace conflict');
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('CONTROL: an unrelated 422 still carries the server reason', async () => {
    fetchMock.mockImplementation(() =>
      reply(422, { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: 'Pick a writable package.' } }),
    );
    renderDialog();
    await typeAndCreate('Field Service');
    const error = await screen.findByTestId('new-blank-app-error');
    expect(error).toHaveTextContent('Pick a writable package.');
    expect(error).not.toHaveTextContent('This name is already taken');
  });

  it('a taken app name refuses before anything is written', async () => {
    step.reserve.mockResolvedValue({ taken: { name: 'field_service', label: 'Field Service' } });
    const { onCreated } = renderDialog();
    await typeAndCreate('Field Service');
    expect(await screen.findByTestId('new-blank-app-error')).toHaveTextContent('This name is already taken');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('a name with nothing to make an identifier from says so, and Create stays off', async () => {
    renderDialog();
    fireEvent.change(await screen.findByTestId('new-blank-app-name'), { target: { value: 'Продажи' } });
    expect(await screen.findByTestId('new-blank-app-error')).toHaveTextContent('Latin letters or Chinese characters');
    expect(screen.getByTestId('new-blank-app-submit')).toBeDisabled();
  });

  it('CONTROL: an empty name leaves Create off and says nothing', async () => {
    renderDialog();
    expect(await screen.findByTestId('new-blank-app-submit')).toBeDisabled();
    expect(screen.queryByTestId('new-blank-app-error')).toBeNull();
  });
});
