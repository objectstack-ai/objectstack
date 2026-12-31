// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#47471 — this page's form says every error it can
 * judge in one submit: under each field, in the pack's words, with the count
 * beside the buttons and the cursor in the first. The browser shows no bubble,
 * and text a box shows but cannot read is refused, never sent as an empty value.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

const DEFS: Record<string, Record<string, unknown>> = {
  name: { type: 'text', label: 'Name' },
  email: { type: 'email', label: 'Email' },
  site: { type: 'url', label: 'Site' },
  tel: { type: 'phone', label: 'Tel' },
  code: { type: 'text', label: 'Code', minLength: 5 },
  age: { type: 'number', label: 'Age', min: 18 },
  qty: { type: 'number', label: 'Qty', scale: 2 },
  due: { type: 'date', label: 'Due' },
  spot: { type: 'location', label: 'Spot', defaultValue: { lat: 999, lng: 0 } },
  extra: { type: 'json', label: 'Extra' },
};
const NAME = { field: 'name', required: true };

let writes: Array<{ method: string; body: Record<string, unknown> }> = [];
let answer: { status: number; body: unknown };

const reply = (status: number, body: unknown) =>
  ({ ok: status < 400, status, statusText: '', json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

function serve(form: Record<string, unknown>, record?: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (init?.method === 'POST' || init?.method === 'PATCH') {
      writes.push({ method: init.method, body: JSON.parse(String(init.body)) });
      return reply(answer.status, answer.body);
    }
    if (path.includes('/meta/form/')) return reply(200, { name: 'contact', label: 'Contact', object: 'inquiry', ...form });
    if (path.includes('/meta/object/')) return reply(200, { name: 'inquiry', fields: DEFS });
    if (path.includes('/data/')) return reply(200, { object: 'inquiry', id: 'r1', record: { id: 'r1', ...record } });
    return reply(200, { slug: 'contact', object: 'inquiry', label: 'Contact', form, objectSchema: { name: 'inquiry', fields: DEFS } });
  }));
  const at = record ? '/forms/contact?recordId=r1' : '/f/contact';
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
        <Route path="/forms/:name" element={<FormPage mode="internal" />} />
      </Routes>
    </MemoryRouter>,
  );
}
const simple = (...fields: unknown[]) => ({ type: 'simple', sections: [{ fields }] });

const box = (name: string) => document.querySelector<HTMLInputElement>(`[data-field="${name}"] :is(input, textarea)`)!;
const drawn = (name: string) => waitFor(() => expect(box(name)).toBeTruthy());
const reason = (name: string) => document.getElementById(`f_${name}-error`)?.textContent ?? null;
const reasons = () => [...document.querySelectorAll('[id$="-error"]')].map((el) => el.textContent);
const count = () => screen.queryByTestId('form-error-count')?.textContent ?? null;
const banner = () => document.querySelector('[id^="form-error:"]');
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  writes = [];
  answer = { status: 200, body: { id: 'r1' } };
  vi.clearAllMocks();
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('one submit says every error the page can judge', () => {
  it('under each field, counted, with the cursor in the first, and no bubble, banner or toast', async () => {
    serve(simple(NAME, 'email', 'site', 'tel', 'code', 'age', 'qty'));
    await drawn('qty');
    await userEvent.type(box('email'), 'abc@');
    await userEvent.type(box('site'), 'not a url');
    await userEvent.type(box('tel'), 'abc');
    await userEvent.type(box('code'), 'ab');
    await userEvent.type(box('age'), '3');
    await userEvent.type(box('qty'), '1.234');
    await press('Submit');

    await waitFor(() => expect(count()).toBe('Fields to fix: 7'));
    expect(reasons()).toEqual([
      'Name is required',
      'Please enter a valid email address',
      'Please enter a valid URL',
      'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .',
      'Code must be at least 5 characters',
      'Age must be at least 18',
      'Decimal places allowed in Qty: 2',
    ]);
    expect(document.activeElement).toBe(box('name'));
    expect(document.querySelector('form')!.noValidate).toBe(true);
    expect(banner()).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('a location whose stored shape the record form refuses is refused here', async () => {
    serve(simple('name', 'spot'));
    await drawn('spot');
    await press('Submit');
    await waitFor(() => expect(reason('spot')).toMatch(/^Invalid location: /));
    expect(writes).toHaveLength(0);
  });

  it('text a box cannot read is refused, not sent as an empty value', async () => {
    serve(simple('name', 'due'));
    await drawn('due');
    await userEvent.type(box('name'), 'Ada');
    await userEvent.type(box('due'), 'soon');
    await press('Submit');
    await waitFor(() => expect(count()).toBe('Fields to fix: 1'));
    expect(reason('due')).toBeTruthy();
    expect(box('due')).toHaveValue('soon');
    expect(document.activeElement).toBe(box('due'));
    expect(writes).toHaveLength(0);

    await userEvent.clear(box('due'));
    await press('Submit');
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(count()).toBeNull();
  });

  it('a sentence the widget draws beside its own box is not drawn twice', async () => {
    serve(simple('extra'));
    await drawn('extra');
    await userEvent.type(box('extra'), 'nope');
    await press('Submit');
    await waitFor(() => expect(count()).toBe('Fields to fix: 1'));
    const copies = screen.getAllByText(reason('extra')!);
    expect(copies.filter((el) => !el.classList.contains('sr-only'))).toHaveLength(1);
    expect(writes).toHaveLength(0);
  });
});

describe('an edit', () => {
  it('does not judge a stored value nobody changed, and judges it once changed', async () => {
    serve(simple('name', 'email'), { name: 'Ada', email: 'n/a' });
    await waitFor(() => expect(box('email')).toHaveValue('n/a'));
    await userEvent.type(box('email'), '!');
    await press('Submit');
    await waitFor(() => expect(reason('email')).toBe('Please enter a valid email address'));
    expect(writes).toHaveLength(0);

    await userEvent.type(box('email'), '{Backspace}');
    await userEvent.type(box('name'), ' Lovelace');
    await press('Submit');
    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Ada Lovelace' } }]));
  });
});

describe('sections that are not all on screen', () => {
  const sections = [{ name: 'you', label: 'You', fields: ['name'] }, { name: 'more', label: 'More', fields: ['email', 'code'] }];

  it('a closed tab with the first error is opened, with the cursor in it', async () => {
    serve({ type: 'tabbed', sections });
    await drawn('email');
    await userEvent.click(screen.getByRole('tab', { name: 'More' }));
    await userEvent.type(box('email'), 'abc@');
    await userEvent.click(screen.getByRole('tab', { name: 'You' }));
    await press('Submit');
    await waitFor(() => expect(document.activeElement).toBe(box('email')));
    expect(screen.getByRole('tab', { name: 'More' })).toHaveAttribute('aria-selected', 'true');
    expect(count()).toBe('Fields to fix: 1');
  });

  it('a wizard step says all of its own errors on Next, and only those', async () => {
    serve({ type: 'wizard', sections: [{ name: 'a', label: 'A', fields: [NAME, 'email'] }, { name: 'b', label: 'B', fields: ['code'] }] });
    await drawn('email');
    await userEvent.type(box('email'), 'abc@');
    await press('Next');
    await waitFor(() => expect(count()).toBe('Fields to fix: 2'));
    expect(reasons()).toEqual(['Name is required', 'Please enter a valid email address']);
    expect(document.activeElement).toBe(box('name'));
  });
});

describe('a server refusal', () => {
  it('keeps its banner and puts the cursor in the first field it names', async () => {
    answer = { status: 400, body: { error: 'Email is taken', code: 'VALIDATION_FAILED', fields: [{ field: 'email', message: 'Email is taken' }] } };
    serve(simple('name', 'email'));
    await drawn('email');
    await userEvent.type(box('email'), 'a@b.co');
    await press('Submit');
    await waitFor(() => expect(document.activeElement).toBe(box('email')));
    expect(reason('email')).toBe('Email is taken');
    expect(banner()?.textContent).toBe('Email is taken');
    expect(count()).toBe('Fields to fix: 1');
  });
});
