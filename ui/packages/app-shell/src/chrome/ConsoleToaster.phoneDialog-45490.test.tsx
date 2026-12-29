/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45490 — on a phone the toaster's place above the bottom bar
 * (objectstack#42236) is where a tall dialog has its footer, so the message of
 * the action before lay over Confirm. While a dialog is open the toaster stands
 * at the top instead; a leaving toast takes no presses.
 *
 * happy-dom has no layout engine: the sizes here are assigned, to the values
 * Chromium measured for the action dialog. The hit test itself is
 * `e2e/toast-under-modal.spec.ts`, in Chromium.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, act, cleanup, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { ConsoleToaster } from './ConsoleToaster.js';
import { ThemeProvider } from './ThemeProvider.js';

const CENTRED = 'position: fixed; top: 50%; left: 50%; translate: -50% -50%;';
const BOTTOM_SHEET = 'position: fixed; top: auto; left: 0px; right: 0px; bottom: 0px;';
const RIGHT_SHEET = 'position: fixed; top: 0px; right: 0px; bottom: 0px;';
const HEADER_BOTTOM = 70;
const PHONE_BOTTOM = 'calc(5rem + env(safe-area-inset-bottom))';

const mounted: HTMLElement[] = [];
const realMatchMedia = window.matchMedia;

function phoneMedia(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === '(max-width: 600px)',
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

/** A Radix-shaped dialog with a header that ends `HEADER_BOTTOM` px below its top. */
function mountDialog(layout: string, box: { top: number; height: number }, role = 'dialog'): HTMLElement {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', role);
  dialog.setAttribute('data-state', 'open');
  dialog.setAttribute('aria-labelledby', `phone-title-${mounted.length}`);
  dialog.setAttribute('style', layout);
  const header = document.createElement('div');
  const title = document.createElement('h2');
  title.id = `phone-title-${mounted.length}`;
  title.textContent = 'Finish';
  header.append(title);
  dialog.append(header, document.createElement('div'));
  const size = (el: HTMLElement, name: string, value: number) =>
    Object.defineProperty(el, name, { configurable: true, value });
  size(dialog, 'offsetTop', box.top);
  size(dialog, 'offsetHeight', box.height);
  size(dialog, 'offsetWidth', 390);
  size(header, 'offsetTop', 20);
  size(header, 'offsetHeight', HEADER_BOTTOM - 20);
  document.body.append(dialog);
  mounted.push(dialog);
  return dialog;
}

async function renderWithToast(): Promise<void> {
  render(<ThemeProvider><ConsoleToaster /></ThemeProvider>);
  act(() => { toast.success('WO-1001 is in progress.'); });
  await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).toBeTruthy());
}

/** The toaster region as it is now: sonner mounts a new one when the anchor moves. */
const place = () => {
  const region = document.querySelector<HTMLElement>('[data-sonner-toaster]')!;
  const y = region.getAttribute('data-y-position');
  return `${y} ${region.style.getPropertyValue(`--mobile-offset-${y}`)}`;
};

const frames = () => act(async () => {
  for (let i = 0; i < 2; i += 1) await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
});

beforeEach(() => phoneMedia(true));
afterEach(() => {
  act(() => { toast.dismiss(); });
  cleanup();
  for (const el of mounted.splice(0)) el.remove();
  window.matchMedia = realMatchMedia;
});

describe('on a phone the toaster steps clear of an open dialog (objectstack#45490)', () => {
  it('a dialog that leaves room above it: at the top of the screen, and back above the bottom bar on close', async () => {
    await renderWithToast();
    expect(place()).toBe(`bottom ${PHONE_BOTTOM}`);

    // 844px window: a 300px dialog centred on 422 starts at 272.
    const dialog = mountDialog(CENTRED, { top: 422, height: 300 });
    await waitFor(() => expect(place()).toBe('top 16px'));

    dialog.setAttribute('data-state', 'closed');
    await waitFor(() => expect(place()).toBe(`bottom ${PHONE_BOTTOM}`));
  });

  it('a dialog with no room above it: below its header, off its close button and its footer', async () => {
    await renderWithToast();
    mountDialog(CENTRED, { top: 422, height: 760 }); // starts at 42
    await waitFor(() => expect(place()).toBe(`top ${42 + HEADER_BOTTOM + 16}px`));
  });

  it('a question (`alertdialog`) and a bottom sheet are cleared too', async () => {
    await renderWithToast();
    const question = mountDialog(CENTRED, { top: 422, height: 200 }, 'alertdialog');
    await waitFor(() => expect(place()).toBe('top 16px'));
    question.remove();
    await waitFor(() => expect(place()).toBe(`bottom ${PHONE_BOTTOM}`));

    mountDialog(BOTTOM_SHEET, { top: 422, height: 422 });
    await waitFor(() => expect(place()).toBe('top 16px'));
  });

  it('a dialog opened over a drawer decides, and the drawer does again when it closes', async () => {
    await renderWithToast();
    mountDialog(RIGHT_SHEET, { top: 0, height: 844 });
    await waitFor(() => expect(place()).toBe(`top ${HEADER_BOTTOM + 16}px`));
    const dialog = mountDialog(CENTRED, { top: 422, height: 300 });
    await waitFor(() => expect(place()).toBe('top 16px'));
    dialog.remove();
    await waitFor(() => expect(place()).toBe(`top ${HEADER_BOTTOM + 16}px`));
  });

  it('CONTROL: a popover, placed by its wrapper, moves nothing', async () => {
    await renderWithToast();
    mountDialog('position: relative;', { top: 300, height: 200 });
    await frames();
    expect(place()).toBe(`bottom ${PHONE_BOTTOM}`);
  });

  it('CONTROL: from 600px up a centred dialog moves nothing', async () => {
    phoneMedia(false);
    await renderWithToast();
    mountDialog(CENTRED, { top: 422, height: 760 });
    await frames();
    const region = document.querySelector<HTMLElement>('[data-sonner-toaster]')!;
    expect(region.getAttribute('data-y-position')).toBe('top');
    expect(region.getAttribute('data-x-position')).toBe('center');
    expect(region.style.getPropertyValue('--offset-top')).toBe('56px');
  });
});
