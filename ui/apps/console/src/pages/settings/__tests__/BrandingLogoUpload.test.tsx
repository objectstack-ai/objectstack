/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Branding logo row's Upload image control (objectstack#39547, ruling D):
 * PNG, JPG, WebP and SVG, judged by content as well as extension, at most
 * 1 MB, for holders of `setup.write`; an upload writes the stored file's path
 * into the row; the server's refusal of the save shows on the row; typing an
 * address still works.
 *
 * Driven through the real `SettingsView` on a Branding payload shaped like the
 * service's manifest, with the upload provider's adapter and the settings api
 * replaced, so each assertion reads what an administrator sees.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { UploadProvider, type UploadAdapter } from '@object-ui/fields';

const getSettingsNamespace = vi.fn();
const saveSettingsNamespace = vi.fn();

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
    saveSettingsNamespace: (...a: unknown[]) => saveSettingsNamespace(...a),
  };
});

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const held = { capabilities: ['setup.access', 'setup.write'] };
vi.mock('@object-ui/permissions', async () => {
  const actual = await vi.importActual<typeof import('@object-ui/permissions')>('@object-ui/permissions');
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      hasCapabilities: (required: string[]) => required.every((c) => held.capabilities.includes(c)),
    }),
  };
});

import { SettingsView } from '../SettingsView';
import { BRANDING_LOGO_MAX_BYTES, judgeLogoPick, sniffLogoType } from '../BrandingLogoUpload';

const LOGO_HELP = 'Shown on the sign-in page, the loading screen and the home header.';

function brandingPayload(locked = false) {
  return {
    manifest: {
      namespace: 'branding',
      label: 'Branding',
      scope: 'tenant',
      readPermission: 'setup.access',
      writePermission: 'setup.write',
      specifiers: [
        { type: 'text', key: 'workspace_name', label: 'Product name', required: false },
        { type: 'url', key: 'logo_url', label: 'Logo URL', required: false, description: LOGO_HELP },
      ],
    },
    values: {
      workspace_name: { value: '', source: 'default' },
      logo_url: locked
        ? { value: 'https://cdn.example.com/env-logo.png', source: 'env', locked: true }
        : { value: '', source: 'default' },
    },
  };
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50];
const SVG = '<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>';
const HTML = '<!doctype html><html><body><script>alert(1)</script></body></html>';

const fileOf = (name: string, content: number[] | string, type = '') =>
  new File([typeof content === 'string' ? content : new Uint8Array(content)], name, { type });

const upload = vi.fn<UploadAdapter['upload']>();
const adapter: UploadAdapter = { name: 'test-presigned', upload: (f, o) => upload(f, o) };

function renderView() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <UploadProvider adapter={adapter}>
        <MemoryRouter initialEntries={['/settings/branding']}>
          <Routes>
            <Route path="/settings/:namespace" element={<SettingsView />} />
          </Routes>
        </MemoryRouter>
      </UploadProvider>
    </I18nProvider>,
  );
}

const logoInput = () =>
  document.querySelector<HTMLInputElement>('[data-settings-key="logo_url"] input[type="url"]')!;
const pick = (file: File) =>
  fireEvent.change(screen.getByTestId('branding-logo-file'), { target: { files: [file] } });

/** The server's refusal of a stored logo the saver did not upload, as the settings door sends it. */
function notYoursRefusal() {
  const err = new Error("Settings for 'branding' are incomplete: logo_url") as Error & {
    status?: number;
    payload?: unknown;
  };
  err.status = 400;
  err.payload = {
    success: false,
    error: {
      code: 'SETTINGS_VALIDATION',
      message: "Settings for 'branding' are incomplete: logo_url — Upload the logo yourself on this page, then save.",
      details: {
        namespace: 'branding',
        fields: [
          {
            field: 'logo_url',
            code: 'invalid_value',
            message: 'Upload the logo yourself on this page, then save.',
            label: 'Logo URL',
            constraint: { reason: 'not_yours' },
          },
        ],
      },
    },
  };
  return err;
}

beforeEach(() => {
  vi.clearAllMocks();
  held.capabilities = ['setup.access', 'setup.write'];
  getSettingsNamespace.mockResolvedValue(brandingPayload());
  upload.mockResolvedValue({
    url: 'http://localhost:3000/api/v1/storage/files/file_abc',
    name: 'logo.png',
    size: PNG.length,
    mimeType: 'image/png',
    meta: { fileId: 'file_abc' },
  });
});
afterEach(cleanup);

describe('the logo pick is judged by extension, content and size before any upload', () => {
  it('sniffs each accepted type from its bytes, and nothing else', () => {
    expect(sniffLogoType(new Uint8Array(PNG))).toBe('image/png');
    expect(sniffLogoType(new Uint8Array(JPEG))).toBe('image/jpeg');
    expect(sniffLogoType(new Uint8Array(WEBP))).toBe('image/webp');
    expect(sniffLogoType(new TextEncoder().encode('\uFEFF' + SVG))).toBe('image/svg+xml');
    expect(sniffLogoType(new TextEncoder().encode(HTML))).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode('GIF89a'))).toBeNull();
  });

  it('admits a file whose name and content agree, and refuses each disagreement', async () => {
    expect(await judgeLogoPick(fileOf('logo.PNG', PNG))).toBeNull();
    expect(await judgeLogoPick(fileOf('logo.jpeg', JPEG))).toBeNull();
    expect(await judgeLogoPick(fileOf('logo.webp', WEBP))).toBeNull();
    expect(await judgeLogoPick(fileOf('logo.svg', SVG))).toBeNull();
    expect(await judgeLogoPick(fileOf('logo.gif', 'GIF89a', 'image/gif'))).toBe('type');
    expect(await judgeLogoPick(fileOf('logo', PNG))).toBe('type');
    // The browser's declared type is not believed: the bytes are.
    expect(await judgeLogoPick(fileOf('logo.svg', HTML, 'image/svg+xml'))).toBe('content');
    expect(await judgeLogoPick(fileOf('logo.svg', PNG))).toBe('content');
  });

  it('refuses a file over 1 MB and admits one of exactly 1 MB', async () => {
    const at = new Uint8Array(BRANDING_LOGO_MAX_BYTES);
    at.set(PNG);
    expect(await judgeLogoPick(new File([at], 'logo.png'))).toBeNull();
    const over = new Uint8Array(BRANDING_LOGO_MAX_BYTES + 1);
    over.set(PNG);
    expect(await judgeLogoPick(new File([over], 'logo.png'))).toBe('size');
  });
});

describe('Branding: the Upload image control under the logo row', () => {
  it('refuses a wrong type, a wrong content and an oversize file on the row, and uploads none', async () => {
    renderView();
    await screen.findByTestId('branding-logo-upload');

    pick(fileOf('logo.gif', 'GIF89a', 'image/gif'));
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a PNG, JPG, WebP or SVG image.');

    pick(fileOf('logo.svg', HTML, 'image/svg+xml'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        "This file's content is not the image type its name says. Choose a PNG, JPG, WebP or SVG image.",
      ),
    );

    const over = new Uint8Array(BRANDING_LOGO_MAX_BYTES + 1);
    over.set(PNG);
    pick(new File([over], 'logo.png', { type: 'image/png' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The logo must be at most 1 MB.'));

    expect(upload).not.toHaveBeenCalled();
    expect(logoInput().value).toBe('');
    expect(screen.queryByTestId('settings-unsaved-count')).toBeNull();
  });

  it('an accepted upload writes the stored file path into the row, and Save sends it', async () => {
    saveSettingsNamespace.mockResolvedValue({ values: { logo_url: { value: '/api/v1/storage/files/file_abc', source: 'tenant' } } });
    renderView();
    await screen.findByTestId('branding-logo-upload');

    const file = fileOf('logo.png', PNG, 'image/png');
    pick(file);

    // The root-relative path the logo door reads, never the adapter's absolute URL.
    await waitFor(() => expect(logoInput().value).toBe('/api/v1/storage/files/file_abc'));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toBe(file);
    expect(screen.getByTestId('branding-logo-uploaded').textContent).toBe('Uploaded. Save to use it as the logo.');

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saveSettingsNamespace).toHaveBeenCalledTimes(1));
    expect(saveSettingsNamespace).toHaveBeenCalledWith('branding', { logo_url: '/api/v1/storage/files/file_abc' });
  });

  it("shows the server's refusal of the uploaded logo on the row, in the server's words", async () => {
    saveSettingsNamespace.mockRejectedValue(notYoursRefusal());
    renderView();
    await screen.findByTestId('branding-logo-upload');

    pick(fileOf('logo.svg', SVG, 'image/svg+xml'));
    await waitFor(() => expect(logoInput().value).toBe('/api/v1/storage/files/file_abc'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const row = document.querySelector<HTMLElement>('[data-settings-key="logo_url"]')!;
    await waitFor(() => expect(row.textContent).toContain('Upload the logo yourself on this page, then save.'));
    expect(logoInput().getAttribute('aria-invalid')).toBe('true');
    // The draft stays, so the administrator can upload again or type an address.
    expect(logoInput().value).toBe('/api/v1/storage/files/file_abc');
  });

  it('says why when the upload fails or returns no stored file, and writes nothing', async () => {
    upload.mockRejectedValueOnce(new Error('Presigned upload request failed (413): too large'));
    renderView();
    await screen.findByTestId('branding-logo-upload');

    pick(fileOf('logo.png', PNG, 'image/png'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'The image could not be uploaded: Presigned upload request failed (413): too large',
      ),
    );

    upload.mockResolvedValueOnce({ url: 'blob:tab-local', name: 'logo.png', size: 1, mimeType: 'image/png' });
    pick(fileOf('logo.png', PNG, 'image/png'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'The upload did not finish, so the logo was not changed. Try again.',
      ),
    );
    expect(logoInput().value).toBe('');
  });

  it('typing an address in the row still works, with the control beside it', async () => {
    saveSettingsNamespace.mockResolvedValue({ values: {} });
    renderView();
    await screen.findByTestId('branding-logo-upload');

    fireEvent.change(logoInput(), { target: { value: 'https://cdn.example.com/logo.svg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(saveSettingsNamespace).toHaveBeenCalledWith('branding', { logo_url: 'https://cdn.example.com/logo.svg' }),
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it('draws no control without setup.write, and the row is unchanged', async () => {
    held.capabilities = ['setup.access'];
    renderView();
    await screen.findByText('Logo URL');
    expect(logoInput()).not.toBeNull();
    expect(screen.queryByTestId('branding-logo-upload')).toBeNull();
    expect(screen.queryByTestId('branding-logo-file')).toBeNull();
  });

  it('is disabled on an env-locked logo row', async () => {
    getSettingsNamespace.mockResolvedValue(brandingPayload(true));
    renderView();
    const button = await screen.findByTestId('branding-logo-upload');
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('is drawn under no other row', async () => {
    renderView();
    await screen.findByTestId('branding-logo-upload');
    expect(screen.getAllByTestId('branding-logo-upload')).toHaveLength(1);
    const wrap = screen.getByTestId('branding-logo-row');
    expect(wrap.querySelector('[data-settings-key="logo_url"]')).not.toBeNull();
    expect(wrap.querySelector('[data-settings-key="workspace_name"]')).toBeNull();
  });
});
