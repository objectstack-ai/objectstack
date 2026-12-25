// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45197 — a link the page follows itself asks once: the click asks,
 * and `confirmUnsavedLeaveTo` takes that answer for the same address. Nothing
 * else is let through on it.
 */

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { confirmUnsavedLeaveTo, registerUnsavedEdits } from './unsavedEdits';

const confirm = vi.fn((_message?: string): boolean => true);
let release = () => {};

/** Click a link the page follows itself: its own handler stops the browser's. */
function clickLink(href: string): void {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.addEventListener('click', (e) => e.preventDefault());
  document.body.append(link);
  link.click();
  link.remove();
}

beforeEach(() => {
  confirm.mockReset().mockReturnValue(true);
  vi.stubGlobal('confirm', confirm);
  release = registerUnsavedEdits('Leave?');
});
afterEach(() => {
  release();
  vi.unstubAllGlobals();
});

describe('confirmUnsavedLeaveTo (objectstack#45197)', () => {
  it('goes without a second question once the click on a link to that address was allowed', async () => {
    const go = vi.fn();
    clickLink('/apps/demo/help?tab=1');
    await Promise.resolve();
    confirmUnsavedLeaveTo('/apps/demo/help?tab=1', go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('reads a link written without a leading slash from the app root, not from where the browser resolves it', () => {
    const address = window.location.href;
    window.history.replaceState(null, '', '/apps/demo/order/record/o-1');
    onTestFinished(() => window.history.replaceState(null, '', address));
    const go = vi.fn();
    clickLink('apps/demo/help');
    confirmUnsavedLeaveTo('/apps/demo/help', go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('asks once itself when no click asked, and Cancel keeps the page', () => {
    confirm.mockReturnValue(false);
    const go = vi.fn();
    confirmUnsavedLeaveTo('/apps/demo/help', go);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
  });

  it('asks again for another address, for a second departure, and after another click', () => {
    clickLink('/apps/demo/help');
    confirmUnsavedLeaveTo('/apps/demo/other', vi.fn());
    expect(confirm).toHaveBeenCalledTimes(2);
    // Used up by the departure above, whatever its address.
    confirmUnsavedLeaveTo('/apps/demo/help', vi.fn());
    expect(confirm).toHaveBeenCalledTimes(3);

    clickLink('/apps/demo/help');
    document.body.click();
    confirmUnsavedLeaveTo('/apps/demo/help', vi.fn());
    expect(confirm).toHaveBeenCalledTimes(5);
  });

  it('a click answered with Cancel allows nothing', () => {
    confirm.mockReturnValueOnce(false);
    clickLink('/apps/demo/help');
    confirmUnsavedLeaveTo('/apps/demo/help', vi.fn());
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('with nothing unsaved, goes at once', () => {
    release();
    const go = vi.fn();
    confirmUnsavedLeaveTo('/apps/demo/help', go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
});
