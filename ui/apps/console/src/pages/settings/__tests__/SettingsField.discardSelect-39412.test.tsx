/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * SettingsField — a closed `select` (and a `radio` group) stays CONTROLLED when
 * its value becomes unset (objectstack#39412, item 4b).
 *
 * Setup → Email on a fresh install: the provider row reads unset (its `smtp`
 * default is not in use, objectstack#39044). Choosing SMTP draws the SMTP rows;
 * Discard drops the draft, the row returns to unset and the SMTP rows go. The
 * trigger kept reading "SMTP": the select was handed `value={undefined}`, and a
 * Radix `Select` that had a value turns uncontrolled on `undefined` and keeps
 * its last item. The page and the control disagreed. An unset value is now
 * `''`, which names no item, so the trigger draws the placeholder again.
 *
 * The page-level pins drive the mail manifest's shape through `SettingsView`;
 * the component pins re-render the field from a value to unset.
 */

import * as React from 'react';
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
import { SettingsField } from '../SettingsField';
import type { Specifier } from '../types';

const SMTP_ONLY = "${data.provider === 'smtp'}";
const API_ONLY = "${data.provider === 'resend' || data.provider === 'postmark'}";

function mailPayload(provider: { value: unknown; source: string }, liveNone: boolean) {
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
        { type: 'password', key: 'api_key', label: 'API key', required: true, visible: API_ONLY },
        { type: 'email', key: 'from_email', label: 'From email', required: true },
      ],
    },
    values: {
      provider: resolved(provider.value, provider.source),
      smtp_host: resolved(null),
      api_key: resolved(null),
      from_email: resolved(null),
    },
    ...(liveNone ? { live: { provider: { value: null, source: 'none' } } } : {}),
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
const providerTrigger = () => rowFor('provider')!.querySelector<HTMLElement>('[role="combobox"]')!;

async function pick(label: string) {
  fireEvent.pointerDown(providerTrigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name: label }));
}

beforeEach(() => {
  vi.clearAllMocks();
  saveSettingsNamespace.mockResolvedValue({ values: {} });
});
afterEach(cleanup);

describe('objectstack#39412 — Discard returns the provider select and its rows together', () => {
  it('unset provider: choose SMTP, Discard → the trigger reads the placeholder and the SMTP rows are gone', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'default' }, true));
    renderView();
    await screen.findByText('From email');
    expect(providerTrigger().textContent).toBe('Select…');

    await pick('SMTP');
    await waitFor(() => expect(rowFor('smtp_host')).not.toBeNull());
    expect(providerTrigger().textContent).toBe('SMTP');

    fireEvent.click(await screen.findByRole('button', { name: /discard/i }));
    await waitFor(() => expect(rowFor('smtp_host')).toBeNull());
    expect(providerTrigger().textContent).toBe('Select…');
  });

  it('CONTROL — stored SMTP: choose Postmark, Discard → the trigger reads SMTP again and the SMTP rows are back', async () => {
    getSettingsNamespace.mockResolvedValue(mailPayload({ value: 'smtp', source: 'global' }, true));
    renderView();
    await screen.findByText('From email');
    expect(providerTrigger().textContent).toBe('SMTP');

    await pick('Postmark');
    await waitFor(() => expect(rowFor('api_key')).not.toBeNull());
    expect(rowFor('smtp_host')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /discard/i }));
    await waitFor(() => expect(rowFor('smtp_host')).not.toBeNull());
    expect(rowFor('api_key')).toBeNull();
    expect(providerTrigger().textContent).toBe('SMTP');
  });
});

/**
 * The field as a page holds it: the person picks a value (the page stores it),
 * then the page drops it again, as Discard does. The pick matters — a value
 * handed in from outside and later withdrawn does not reproduce the stale
 * item; one the control itself reported does.
 */
function Held({ spec }: { spec: Specifier }) {
  const [value, setValue] = React.useState<unknown>(undefined);
  return (
    <>
      <SettingsField spec={spec} value={value} onChange={setValue} />
      <button type="button" onClick={() => setValue(undefined)}>reset</button>
    </>
  );
}

describe('objectstack#39412 — a closed select or radio group whose value the page drops shows nothing chosen', () => {
  const OPTIONS = [
    { value: 'smtp', label: 'SMTP' },
    { value: 'log', label: 'Log' },
  ];

  it('select: picked, then dropped → the trigger reads the placeholder', async () => {
    render(<Held spec={{ type: 'select', key: 'provider', label: 'Provider', options: OPTIONS }} />);
    const trigger = screen.getByRole('combobox');
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'SMTP' }));
    expect(screen.getByRole('combobox')).toHaveTextContent('SMTP');

    fireEvent.click(screen.getByRole('button', { name: 'reset' }));
    expect(screen.getByRole('combobox')).toHaveTextContent('Select…');
  });

  it('radio: picked, then dropped → no item stays checked', () => {
    render(<Held spec={{ type: 'radio', key: 'provider', label: 'Provider', options: OPTIONS }} />);
    fireEvent.click(screen.getByRole('radio', { name: 'SMTP' }));
    expect(screen.getByRole('radio', { name: 'SMTP' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'reset' }));
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
  });

  it('CONTROL — a value among the options is shown, in both controls', () => {
    render(<SettingsField spec={{ type: 'select', key: 'a', label: 'A', options: OPTIONS }} value="log" onChange={vi.fn()} />);
    expect(screen.getByRole('combobox')).toHaveTextContent('Log');
    cleanup();
    render(<SettingsField spec={{ type: 'radio', key: 'b', label: 'B', options: OPTIONS }} value="log" onChange={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Log' })).toBeChecked();
  });
});
