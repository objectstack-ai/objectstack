// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44786: a public form opened by its own link shows the product
 * name and logo an administrator saved, each judged alone; nothing when none is
 * saved, and nothing inside a frame.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { initRuntimeConfig } from '@object-ui/app-shell';
import { FormPage } from './FormPage';
// `readThankYouAnswerFields` loads this module with `import()`; importing it
// here pays that load at collection, outside every case's wait.
import '../specApiSchemas';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

const LOGO = 'https://acme.test/logo.svg';
const FORM = {
  name: 'contact',
  object: 'inquiry',
  label: 'Contact us',
  type: 'simple',
  sections: [{ fields: ['subject'] }],
  submitBehavior: { kind: 'thank-you', title: 'All done' } as Record<string, unknown>,
};
const OBJECT = { name: 'inquiry', label: 'Inquiry', fields: { subject: { type: 'text', label: 'Subject' } } };

/** Boots the console on `branding` and opens the form at `path`. */
async function open(branding: Record<string, unknown>, { path = '/f/contact', form = FORM } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const body = url.includes('/runtime/config') ? { branding }
      : url.includes('/meta/form/') ? form
      : url.includes('/meta/object/') ? OBJECT
      : init?.method === 'POST' ? { object: 'inquiry', id: 'inquiry-1' }
      : { slug: 'contact', object: 'inquiry', form, objectSchema: OBJECT };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  await initRuntimeConfig();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
        <Route path="/forms/:name" element={<FormPage mode="internal" />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByLabelText(/Subject/);
}
const brand = () => screen.queryByTestId('public-form-brand');
const logo = () => brand()?.querySelector('img') ?? null;
const both = { productName: 'Acme CRM', logoUrl: LOGO, saved: { productName: true, logoUrl: true } };

beforeEach(() => { createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false }); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('objectstack#44786: the brand on a public form', () => {
  it('opened by its own link: the saved name and logo, the logo without a second reading of the name', async () => {
    await open(both);
    expect(brand()).toHaveTextContent('Acme CRM');
    expect(logo()).toHaveAttribute('src', LOGO);
    expect(logo()).toHaveAttribute('alt', '');
  });

  it('a saved name without a logo: the name alone, not the deployment logo', async () => {
    await open({ ...both, saved: { productName: true, logoUrl: false } });
    expect(brand()).toHaveTextContent('Acme CRM');
    expect(logo()).toBeNull();
  });

  it('a saved logo without a name: the logo alone, and the deployment name nowhere', async () => {
    await open({ ...both, productName: 'Env Product', saved: { productName: false, logoUrl: true } });
    expect(logo()).toHaveAttribute('alt', '');
    expect(brand()).toHaveTextContent('');
    expect(screen.queryByText('Env Product')).toBeNull();
  });

  it.each([
    ['nothing saved', { ...both, saved: { productName: false, logoUrl: false } }],
    ['a runtime that does not say what is saved', { productName: 'Env Product', logoUrl: LOGO }],
  ])('%s: nothing is drawn', async (_name, branding) => {
    await open(branding);
    expect(brand()).toBeNull();
  });

  it('a logo that fails to load leaves the name, and nothing where it stood alone', async () => {
    await open(both);
    fireEvent.error(logo()!);
    expect(logo()).toBeNull();
    expect(brand()).toHaveTextContent('Acme CRM');
  });

  it('a logo alone that fails to load leaves nothing', async () => {
    await open({ ...both, saved: { productName: false, logoUrl: true } });
    fireEvent.error(logo()!);
    expect(brand()).toBeNull();
  });

  it.each([
    ['a frame', () => ({}) as Window],
    ['a frame whose parent refuses access', () => { throw new DOMException('Blocked', 'SecurityError'); }],
  ])('inside %s: nothing is drawn', async (_name, top) => {
    vi.spyOn(window, 'top', 'get').mockImplementation(top);
    await open(both);
    expect(brand()).toBeNull();
  });

  it.each([
    ['the thank-you message', FORM.submitBehavior, 'All done'],
    ['a refused redirect', { kind: 'redirect', url: 'https://elsewhere.example/' }, 'Thank you!'],
    ['a waiting redirect', { kind: 'redirect', url: '/elsewhere', delayMs: 60_000 }, 'Redirecting…'],
  ])('stays above %s', async (_name, submitBehavior, closing) => {
    await open(both, { form: { ...FORM, submitBehavior } });
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByText(closing);
    expect(brand()).toHaveTextContent('Acme CRM');
  });

  it('control: the same form inside the console draws no brand of its own', async () => {
    await open(both, { path: '/forms/contact' });
    expect(brand()).toBeNull();
  });
});
