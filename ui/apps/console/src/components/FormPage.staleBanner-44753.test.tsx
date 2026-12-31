// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#44753 — answering a refused row used to clear its
 * own mark and leave the page naming it until the next submit. What the page
 * says beside the rows — the count for its own refusals, the banner for the
 * server's — follows the marks still standing, on every form type; a refusal
 * that names no row keeps its banner until the next submit.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

const BOTH_REQUIRED = [{ field: 'name', required: true }, { field: 'email', required: true }];

function renderForm(form: Record<string, unknown>, refusal: { status: number; body: unknown }) {
  const reply = (ok: boolean, status: number, body: unknown) =>
    ({ ok, status, statusText: '', json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
  const payload = {
    slug: 'contact-us',
    object: 'showcase_inquiry',
    label: 'Contact us',
    form,
    objectSchema: {
      name: 'showcase_inquiry',
      fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } },
    },
  };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? reply(false, refusal.status, refusal.body) : reply(true, 200, payload)));
  const route = <Route path="/f/:slug" element={<FormPage mode="public" />} />;
  render(<MemoryRouter initialEntries={['/f/contact-us']}><Routes>{route}</Routes></MemoryRouter>);
}

const NOT_REACHED = { status: 500, body: { error: 'must not be reached' } };
const simple = (fields: unknown[]) => ({ type: 'simple', sections: [{ fields }] });
const name = () => screen.findByLabelText(/^Name/);
const email = () => screen.findByLabelText(/^Email/);
const press = (label: string) => userEvent.click(screen.getByRole('button', { name: label }));
/** The banner: its id is the one the page mints for it. */
const count = () => screen.queryByTestId('form-error-count')?.textContent ?? null;
const banner = () => document.querySelector('[id^="form-error:"]')?.textContent ?? null;

/** A filled form the server refuses with `body`. */
async function refusedByServer(status: number, body: unknown) {
  renderForm(simple(['name', 'email']), { status, body });
  await userEvent.type(await name(), 'Ada');
  await userEvent.type(await email(), 'ada');
  await press('Submit');
  await waitFor(() => expect(banner()).not.toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('#44753 — the count of a required refusal follows the fields still empty', () => {
  it('counts only the other field after one is filled, and goes when both are, with no new submit', async () => {
    renderForm(simple(BOTH_REQUIRED), NOT_REACHED);
    await name();
    await press('Submit');
    expect(count()).toBe('Fields to fix: 2');
    expect(banner()).toBeNull();

    await userEvent.type(await name(), 'Ada');
    expect(count()).toBe('Fields to fix: 1');
    expect(screen.queryByText('Name is required')).toBeNull();
    expect(screen.getByText('Email is required')).toBeInTheDocument();

    await userEvent.type(await email(), 'ada@example.com');
    expect(count()).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('follows the fields across the tabs of a tabbed form', async () => {
    const sections = BOTH_REQUIRED.map((f) => ({ name: f.field, label: `${f.field} tab`, fields: [f] }));
    renderForm({ type: 'tabbed', sections }, NOT_REACHED);
    await name();
    await press('Submit');
    await userEvent.type(await name(), 'Ada');
    expect(count()).toBe('Fields to fix: 1');
    await userEvent.click(screen.getByRole('tab', { name: 'email tab' }));
    await userEvent.type(await email(), 'ada@example.com');
    expect(count()).toBeNull();
  });

  it('a wizard step stops reading as refused once its last marked field is filled', async () => {
    renderForm(
      { type: 'wizard', sections: [{ name: 'you', label: 'You', fields: BOTH_REQUIRED }, { name: 'end', label: 'End', fields: [] }] },
      NOT_REACHED,
    );
    await name();
    await press('Next');
    const state = () => screen.getByTestId('form-step:you').getAttribute('data-state');
    expect(state()).toBe('invalid');
    await userEvent.type(await name(), 'Ada');
    expect(state()).toBe('invalid');
    await userEvent.type(await email(), 'ada@example.com');
    expect(state()).toBe('current');
    expect(banner()).toBeNull();
  });
});

describe('#44753 — a server refusal', () => {
  const FIELDS = [
    { field: 'name', code: 'max_length', message: 'Name is too long' },
    { field: 'email', code: 'invalid_format', message: 'Email is not valid' },
  ];

  it('naming no field keeps its banner while the form is edited', async () => {
    await refusedByServer(400, { error: 'Submissions are closed today', code: 'VALIDATION_FAILED' });
    await userEvent.type(await name(), ' Lovelace');
    await userEvent.type(await email(), '@example.com');
    expect(banner()).toBe('Submissions are closed today');
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it('naming two fields drops each as it is answered', async () => {
    await refusedByServer(400, {
      error: 'Name is too long; Email is not valid', code: 'VALIDATION_FAILED', fields: FIELDS,
    });
    expect(banner()).toBe('Name is too long; Email is not valid');
    await userEvent.type(await name(), 'x');
    expect(banner()).toBe('Email is not valid');
    await userEvent.type(await email(), 'x');
    expect(banner()).toBeNull();
  });

  it('naming the one duplicate field goes when that field is edited', async () => {
    await refusedByServer(409, { error: 'This email is taken', code: 'UNIQUE_VIOLATION', field: 'email' });
    expect(banner()).toBe('This email is taken');
    await userEvent.type(await email(), 'x');
    expect(banner()).toBeNull();
  });

  it('with a rule no field carries keeps saying that rule', async () => {
    await refusedByServer(400, {
      error: 'joined', code: 'VALIDATION_FAILED',
      fields: [FIELDS[1], { field: '_record', code: 'rule_violation', message: 'Pick a later date' }],
    });
    await userEvent.type(await email(), 'x');
    expect(banner()).toBe('Pick a later date');
  });

  it('of permission keeps its banner, whatever fields it lists', async () => {
    await refusedByServer(403, { error: 'denied', code: 'PERMISSION_DENIED', fields: FIELDS });
    const said = banner();
    await userEvent.type(await name(), 'x');
    await userEvent.type(await email(), 'x');
    expect(banner()).toBe(said);
  });
});
