/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — what `SchemaRenderer` draws in a block's place, and an
 * action that failed without a reason, read the bundle.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, useAction } from '../context/ActionContext';
import { useActionRunner } from '../hooks/useActionRunner';
import { SchemaErrorBoundary, SchemaRenderer } from '../SchemaRenderer';

const Crash: React.FC = () => {
  throw new Error('Widget exploded!');
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const EN = {
  named: 'Component "crash" failed to render', plain: 'Component failed to render',
  retry: 'Retry', loading: 'Loading…', failed: 'Action failed',
};
const DE: typeof EN = {
  named: 'Komponente „crash“ konnte nicht angezeigt werden', plain: 'Komponente konnte nicht angezeigt werden',
  retry: 'Erneut versuchen', loading: 'Wird geladen…', failed: 'Aktion fehlgeschlagen',
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the renderer in %s', (_name, wrapper, w) => {
  it('a block that threw, named or not, and its retry', () => {
    render(<SchemaErrorBoundary componentType="crash"><Crash /></SchemaErrorBoundary>, { wrapper });
    expect(screen.getByText(w.named)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.retry })).toBeInTheDocument();
    cleanup();
    render(<SchemaErrorBoundary><Crash /></SchemaErrorBoundary>, { wrapper });
    expect(screen.getByText(w.plain)).toBeInTheDocument();
  });

  it('a block whose plugin is still loading, never its type', () => {
    ComponentRegistry.registerLazy('slow-44828', () => new Promise(() => {}));
    render(<SchemaRenderer schema={{ type: 'slow-44828' } as never} />, { wrapper });
    expect(screen.getByRole('status')).toHaveTextContent(new RegExp(`^${w.loading}$`));
  });

  it('an action that failed and gave no reason', async () => {
    const refuse = { refuse: async () => ({ success: false }) };
    const action = { type: 'refuse', name: 'x' } as never;
    const runner = renderHook(() => useActionRunner({}), { wrapper });
    runner.result.current.runner.registerHandler('refuse', refuse.refuse as never);
    await act(async () => {
      await runner.result.current.execute(action);
    });
    expect(runner.result.current.error).toBe(w.failed);

    const Outer = wrapper ?? React.Fragment;
    const shared = renderHook(() => useAction(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Outer><ActionProvider handlers={refuse as never}>{children}</ActionProvider></Outer>
      ),
    });
    await act(async () => {
      await shared.result.current.execute(action);
    });
    expect(shared.result.current.error).toBe(w.failed);
  });
});
