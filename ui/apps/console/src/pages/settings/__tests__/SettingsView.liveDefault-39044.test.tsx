/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * SettingsView — a key still at its manifest default, while the server states
 * that nothing is in use for it (`live[key].source === 'none'`), shows as
 * unset (objectstack#39044).
 *
 * The mail namespace declares `provider` with the default `smtp`. On a fresh
 * install nothing is saved, the live transport is the development log, and the
 * namespace read answers `provider: { value: 'smtp', source: 'default' }` with
 * `live.provider: { value: null, source: 'none' }`. The page drew SMTP with an
 * empty Host under a banner saying no mail leaves the machine. The row now
 * reads unset, so the SMTP rows (visible only for `smtp`) stay hidden until a
 * provider is chosen. A value somebody stored is shown as stored, whatever is
 * live: the banner states the live one.
 *
 * The fixture is the mail manifest's shape.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const getSettingsNamespace = vi.fn();
const saveSettingsNamespace = vi.fn();

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
    saveSettingsNamespace: (...a: unknown[]) => saveSettingsNamespace(...a),
    runSettingsAction: vi.fn(),
  };
});

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';

const SMTP_ONLY = "${data.provider === 'smtp'}";
const API_ONLY = "${data.provider === 'resend' || data.provider === 'postmark'}";

type Live = { value: string | null; source: 'settings' | 'environment' | 'none' };

function mailPayload(provider: { value: unknown; source: string }, live?: Live) {
  const resolved = (value: unknown, source = 'default') => ({ value, source, locked: false });
  return {
    manifest: {
      namespace: 'mail',
      label: 'Email',
      specifiers: [
        { type: 'select', key: 'provider', label: 'Provider', required: true, default: 'smtp',
          options: [
            { value: 'smtp', label: 'SMTP' },
            { value: 'resend', label: 'Resend' },
            { value: 'postmark', label: 'Postmark' },
            { value: 'log', label: 'None (log only — no real delivery)' },
          ] },
        { type: 'text', key: 'smtp_host', label: 'Host', required: true, visible: SMTP_ONLY },
        { type: 'number', key: 'smtp_port', label: 'Port', required: false, default: 587, visible: SMTP_ONLY },
        { type: 'password', key: 'api_key', label: 'API key', required: true, visible: API_ONLY },
        { type: 'email', key: 'from_email', label: 'From email', required: true },
      ],
    },
    values: {
      provider: { ...resolved(provider.value, provider.source) },
      smtp_host: resolved(null),
      smtp_port: resolved(587),
      api_key: resolved(null),
      from_email: resolved(null),
    },
    ...(live ? { live: { provider: live } } : {}),
  };
}

function renderView() {
  return render(
    <MemoryRouter initialEntries={['/settings/mail']}>
      <Routes>
        <Route path="/settings/:namespace" element={<SettingsView />} />
      </Routes>
    </MemoryRouter>,
  );
}

const rowFor = (key: string) => document.querySelector<HTMLElement>(`[data-settings-key="${key}"]`);
/** What the Provider select's trigger reads. */
async function providerReads(): Promise<string> {
  await screen.findByText('From email');
  return rowFor('provider')?.querySelector('[role="combobox"]')?.textContent ?? '';
}

const NOTHING_IN_USE: Live = { value: null, source: 'none' };

beforeEach(() => {
  vi.clearAllMocks();
  saveSettingsNamespace.mockResolvedValue({ values: {} });
});
afterEach(cleanup);

describe('SettingsView — a default the server states is not in use reads unset (objectstack#39044)', () => {
  it('(a) provider at its default `smtp` with nothing live: the select is unset and the SMTP rows are hidden', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'default' }, NOTHING_IN_USE));
    renderView();

    const reads = await providerReads();
    expect(reads).not.toContain('SMTP');
    expect(reads).toBe('Select…');
    expect(rowFor('smtp_host')).toBeNull();
    expect(rowFor('smtp_port')).toBeNull();
    expect(rowFor('api_key')).toBeNull();
    expect(rowFor('from_email')).not.toBeNull();
  });

  it('(a) choosing SMTP then shows its rows', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'default' }, NOTHING_IN_USE));
    renderView();
    await providerReads();
    expect(rowFor('smtp_host')).toBeNull();

    const trigger = rowFor('provider')!.querySelector<HTMLElement>('[role="combobox"]')!;
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'SMTP' }));

    await waitFor(() => expect(rowFor('smtp_host')).not.toBeNull());
    expect(rowFor('provider')!.querySelector('[role="combobox"]')!.textContent).toBe('SMTP');
  });

  it('(a) a save that leaves the provider unset is blocked on Provider, not on the hidden Host', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'default' }, NOTHING_IN_USE));
    renderView();
    await providerReads();
    fireEvent.change(rowFor('from_email')!.querySelector('input')!, { target: { value: 'ops@example.com' } });
    fireEvent.click(await screen.findByRole('button', { name: /save/i }));

    await waitFor(() => expect(rowFor('provider')!.querySelector('[role="alert"]')).not.toBeNull());
    expect(saveSettingsNamespace).not.toHaveBeenCalled();
    expect(rowFor('from_email')!.querySelector('[role="alert"]')).toBeNull();
    expect(rowFor('smtp_host')).toBeNull();
  });

  it('(b) a stored `smtp` is shown as SMTP with its rows, as before', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'global' }, NOTHING_IN_USE));
    renderView();

    expect(await providerReads()).toBe('SMTP');
    expect(rowFor('smtp_host')).not.toBeNull();
    expect(rowFor('smtp_port')).not.toBeNull();
  });

  it('(c) a stored provider that differs from the live one is shown as stored', async () => {
    getSettingsNamespace.mockResolvedValue(
      mailPayload({ value: 'postmark', source: 'global' }, { value: 'smtp', source: 'environment' }),
    );
    renderView();

    expect(await providerReads()).toBe('Postmark');
    expect(rowFor('api_key')).not.toBeNull();
    expect(rowFor('smtp_host')).toBeNull();
  });

  it('CONTROL — a default with no live statement, or one in use, is shown as the default', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'default' }));
    renderView();
    expect(await providerReads()).toBe('SMTP');
    expect(rowFor('smtp_host')).not.toBeNull();
    cleanup();

    getSettingsNamespace.mockResolvedValue(
      mailPayload({ value: 'smtp', source: 'default' }, { value: 'smtp', source: 'environment' }),
    );
    renderView();
    expect(await providerReads()).toBe('SMTP');
    expect(rowFor('smtp_host')).not.toBeNull();
  });
});
