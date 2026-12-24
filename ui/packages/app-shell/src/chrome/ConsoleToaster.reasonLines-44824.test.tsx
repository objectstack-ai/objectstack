// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44824 — an action with no dialog that refuses with several
 * `reasons` answers them as a toast. The server joins the sentences with line
 * breaks, and the toast's title collapsed them into one paragraph. The dialog
 * already keeps them (`whitespace-pre-line`); the toast now does too.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, act, cleanup, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { ConsoleToaster } from './ConsoleToaster.js';
import { ThemeProvider } from './ThemeProvider.js';

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  cleanup();
});

async function titleOf(raise: () => void): Promise<HTMLElement> {
  render(
    <ThemeProvider>
      <ConsoleToaster />
    </ThemeProvider>,
  );
  act(raise);
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-sonner-toast] [data-title]');
    expect(el, 'no toast title was drawn').toBeTruthy();
    return el as HTMLElement;
  });
}

describe('ConsoleToaster keeps the lines of a refusal (objectstack#44824)', () => {
  it('draws the title of a several-line refusal with its line breaks kept', async () => {
    const message = 'Item A is short by 2.\nItem B is short by 5.\nItem C is short by 1.\nNothing was posted.';
    // Raised bare, as the action runtime raises a failed run.
    const title = await titleOf(() => {
      toast.error(message);
    });
    expect(title.textContent).toBe(message);
    expect(title.classList.contains('whitespace-pre-line')).toBe(true);
  });

  it('keeps them when the call site brings title classes of its own', async () => {
    const title = await titleOf(() => {
      toast.error('One\nTwo', { classNames: { title: 'font-semibold' } });
    });
    expect(title.classList.contains('whitespace-pre-line')).toBe(true);
    expect(title.classList.contains('font-semibold')).toBe(true);
  });
});
