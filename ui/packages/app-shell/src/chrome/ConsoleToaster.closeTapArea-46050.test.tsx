// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46050 — an action's refusal waits to be closed, and sonner's
 * close button is 20px. On a phone it answers a tap 12px around it as well:
 * 20 + 2 × 12 is a finger's 44px.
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

describe('the close button of a console toast on a phone (objectstack#46050)', () => {
  it.each(['error', 'success'] as const)('takes a tap 12px around it: %s', async (type) => {
    render(
      <ThemeProvider>
        <ConsoleToaster />
      </ThemeProvider>,
    );
    act(() => {
      toast[type]('Short by 2.');
    });
    const button = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-sonner-toast] [data-close-button]');
      expect(el, 'no close button was drawn').toBeTruthy();
      return el as HTMLElement;
    });
    // jsdom lays nothing out, so the classes that make the area are what is pinned.
    expect([...button.classList]).toEqual(
      expect.arrayContaining(['max-sm:after:absolute', 'max-sm:after:-inset-3', 'max-sm:after:content-[""]']),
    );
  });
});
