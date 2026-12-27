// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu's language dialog (objectstack#39902): the fixed order, the
 * current language checked through `resolveBuiltInLanguage`, the unsaved-edit
 * guard on every pick, the explicit close after a pick, and the hint marker
 * for languages the app's content is not translated into. Driven through the
 * real i18n provider and the real `useLanguageSelection`, over a fake
 * `sys_user` row.
 */

// The rules' evaluator loads here, not inside the first case that reaches it.
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React, { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

const session = vi.hoisted(() => ({ adapter: null as unknown }));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'usr_1' }, isAuthenticated: true, isLoading: false }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => session.adapter,
}));

import { LanguageDialog } from '../LanguageDialog';
import { orderLanguages } from '../LanguageOptions';
import { useRegisterUnsavedEdits } from '../../chrome/unsavedEdits';

const QUESTION = 'You have unsaved changes. Are you sure you want to leave?';

function fakeUserAdapter() {
  const row: { id: string; locale: string | null } = { id: 'usr_1', locale: null };
  return {
    row,
    findOne: vi.fn(async () => ({ ...row })),
    update: vi.fn(async (_object: string, _id: string, patch: { locale?: string | null }) => {
      row.locale = patch.locale ?? null;
      return { ...row };
    }),
  };
}
let adapter: ReturnType<typeof fakeUserAdapter>;

/** A page holding one edit until saved, registered while dirty. */
function DraftPage({ dirty }: { dirty: boolean }) {
  useRegisterUnsavedEdits(dirty, QUESTION);
  return null;
}

/** The dialog's host: its open state outside the dialog, as the account menu keeps it. */
function Host({ dirty = false }: { dirty?: boolean }) {
  const { language } = useObjectTranslation();
  const [open, setOpen] = useState(true);
  return (
    <>
      <span data-testid="language">{language}</span>
      <span data-testid="open">{String(open)}</span>
      <DraftPage dirty={dirty} />
      <LanguageDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

function mount(opts: { language?: string; dirty?: boolean } = {}) {
  render(
    <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }}>
      <Host dirty={opts.dirty} />
    </I18nProvider>,
  );
}

const cell = (code: string) => screen.getByTestId(`language-dialog-option-${code}`);
const cellCodes = () =>
  within(screen.getByTestId('language-dialog-option-grid'))
    .getAllByRole('button')
    .map((b) => b.getAttribute('data-testid')!.replace('language-dialog-option-', ''));

let confirmSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.clear();
  adapter = fakeUserAdapter();
  session.adapter = adapter;
  confirmSpy = vi.fn((_message?: string): boolean => false);
  vi.stubGlobal('confirm', confirmSpy);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the language order is fixed (objectstack#39902)', () => {
  it('简体中文, 繁體中文, English, 日本語, 한국어, then the rest by English name, Arabic last', () => {
    expect(orderLanguages([...PLATFORM_LOCALE_TAGS])).toEqual([
      'zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'de', 'pt-BR', 'ru', 'es', 'ar',
    ]);
  });

  it('does not follow the input order', () => {
    expect(orderLanguages(['ar', 'es', 'ko', 'en', 'zh-Hans'])).toEqual(['zh-Hans', 'en', 'ko', 'es', 'ar']);
  });

  it('the dialog draws every offered language in that order', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    expect(cellCodes()).toEqual(orderLanguages([...PLATFORM_LOCALE_TAGS]));
  });
});

describe('the cells', () => {
  it('a zh-CN session checks 简体中文, and only it', async () => {
    mount({ language: 'zh-CN' });
    await screen.findByTestId('language-dialog');
    const pressed = cellCodes().filter((code) => cell(code).getAttribute('aria-pressed') === 'true');
    expect(pressed).toEqual(['zh-Hans']);
  });

  it('each cell names the language natively above its English name; English once', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    expect(cell('ja')).toHaveTextContent(/^日本語Japanese$/);
    expect(cell('pt-BR')).toHaveTextContent(/^Português \(Brasil\)Portuguese \(Brazil\)$/);
    expect(cell('en')).toHaveTextContent(/^English$/);
  });

  it('only the Arabic name runs right to left; its cell starts where the text of the page starts', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    expect(cell('ar').querySelector('bdi')?.getAttribute('dir')).toBe('rtl');
    expect(cell('ar').className).toContain('text-start');
    expect(cell('fr').querySelector('bdi')?.getAttribute('dir')).toBeNull();
  });

  it('no search box at eleven languages', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    expect(screen.queryByTestId('language-dialog-option-search')).toBeNull();
  });

  it('no hint while the app content list is not known', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    expect(screen.queryByTestId('language-dialog-option-app-content-default')).toBeNull();
  });
});

describe('a pick', () => {
  it('on a clean page switches, stores the language and closes the dialog', async () => {
    mount();
    await screen.findByTestId('language-dialog');
    fireEvent.click(cell('ja'));
    await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('ja'));
    await waitFor(() => expect(adapter.row.locale).toBe('ja'));
    expect(screen.getByTestId('open').textContent).toBe('false');
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('with unsaved edits asks first; Cancel keeps the language, the column and the dialog', async () => {
    mount({ dirty: true });
    await screen.findByTestId('language-dialog');
    fireEvent.click(cell('ja'));
    expect(confirmSpy).toHaveBeenCalledWith(QUESTION);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('language').textContent).toBe('en');
    expect(adapter.update).not.toHaveBeenCalled();
    expect(screen.getByTestId('open').textContent).toBe('true');
    expect(screen.getByTestId('language-dialog')).toBeInTheDocument();
  });

  it('with unsaved edits asks on the current language too', async () => {
    mount({ dirty: true });
    await screen.findByTestId('language-dialog');
    fireEvent.click(cell('en'));
    expect(confirmSpy).toHaveBeenCalledWith(QUESTION);
    expect(screen.getByTestId('open').textContent).toBe('true');
  });

  it('works from the keyboard alone: Tab reaches a language, Enter picks it', async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByTestId('language-dialog');
    const target = cell('ja');
    // Tab through the dialog (focus is trapped inside it) until 日本語 holds focus.
    for (let i = 0; i < 20 && document.activeElement !== target; i += 1) await user.tab();
    expect(document.activeElement).toBe(target);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(adapter.row.locale).toBe('ja'));
    expect(screen.getByTestId('language').textContent).toBe('ja');
    expect(screen.getByTestId('open').textContent).toBe('false');
  });

  it('Space picks too', async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByTestId('language-dialog');
    const target = cell('ko');
    for (let i = 0; i < 20 && document.activeElement !== target; i += 1) await user.tab();
    expect(document.activeElement).toBe(target);
    await user.keyboard(' ');
    await waitFor(() => expect(adapter.row.locale).toBe('ko'));
  });

  it('with unsaved edits and OK switches and closes', async () => {
    confirmSpy.mockReturnValue(true);
    mount({ dirty: true });
    await screen.findByTestId('language-dialog');
    fireEvent.click(cell('ko'));
    await waitFor(() => expect(adapter.row.locale).toBe('ko'));
    expect(screen.getByTestId('open').textContent).toBe('false');
  });
});
