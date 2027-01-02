// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46603 — a page held in Design mode scrolls where it scrolls in a
 * box of its own, and the hold lets nothing else through.
 *
 * Real subjects: `RouteFader` over the real design-mode controller, at a held
 * address. happy-dom lays nothing out, so the box's sizes are given; and it sends
 * an event where it is told, so each is sent where a browser sends it over an
 * inert page: to an element around the page.
 */

import '@testing-library/jest-dom/vitest';
// First loads of the source's dynamic imports, paid at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RouteFader } from '../../chrome/RouteFader';
import { DesignModeProvider, useDesignModeController } from '../designMode';

const pressed = vi.fn();

function Console() {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <button type="button" onClick={() => { mode.enter(); }}>enter</button>
      <button type="button" onClick={mode.cancel}>leave</button>
      <input aria-label="panel field" />
      <div data-testid="slot" tabIndex={-1}>
        <aside data-testid="panel" />
        <RouteFader>
          <div data-testid="outer">
            <div data-testid="inner"><button type="button" onClick={pressed} onKeyDown={pressed}>Send</button></div>
          </div>
        </RouteFader>
      </div>
    </DesignModeProvider>
  );
}

/** A box `height` tall over `content`, its left edge at 0 and its top at `top`. */
function size(id: string, top: number, height: number, content: number) {
  const el = screen.getByTestId(id);
  el.style.overflowY = 'auto';
  for (const [key, value] of Object.entries({ clientHeight: height, scrollHeight: content, clientWidth: 400, scrollWidth: 400 })) {
    Object.defineProperty(el, key, { value, configurable: true });
  }
  el.getBoundingClientRect = () => new DOMRect(0, top, 400, height);
  return el;
}

function mount(path = '/apps/crm/developer/api-console') {
  render(<MemoryRouter initialEntries={[path]}><Console /></MemoryRouter>);
  return { outer: size('outer', 0, 400, 1000), inner: size('inner', 200, 100, 300) };
}

/** Sends the wheel; whether the page took it from the browser. */
function wheel(target: Element, clientY: number, deltaY: number, more: object = {}) {
  const event = createEvent.wheel(target, { deltaY, cancelable: true });
  // happy-dom's wheel event carries no position and no modifier keys.
  for (const [name, value] of Object.entries({ clientX: 50, clientY, ...more })) {
    Object.defineProperty(event, name, { value });
  }
  fireEvent(target, event);
  return event.defaultPrevented;
}
function touch(type: 'touchStart' | 'touchMove', clientY: number) {
  const slot = screen.getByTestId('slot');
  const event = createEvent[type](slot, { touches: [{ identifier: 1, target: slot, clientX: 50, clientY }], cancelable: true });
  fireEvent(slot, event);
  return event.defaultPrevented;
}
const key = (name: string, target: Element = document.body) => !fireEvent.keyDown(target, { key: name });
const enter = () => fireEvent.click(screen.getByText('enter'));

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('a wheel over a held page scrolls the box under it, then the one around it, then is left to the browser', () => {
  const { outer, inner } = mount();
  enter();
  const slot = screen.getByTestId('slot');
  expect(wheel(slot, 250, 150)).toBe(true);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([150, 0]);
  wheel(slot, 250, 150);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([200, 0]);
  expect(wheel(slot, 250, 150)).toBe(true);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([200, 150]);
  // Beside the inner box only the outer one is under the pointer.
  wheel(slot, 50, -50);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([200, 100]);
  outer.scrollTop = 600;
  expect(wheel(slot, 50, 150)).toBe(false);
  // Ctrl and the wheel zoom the page.
  expect(wheel(slot, 50, -50, { ctrlKey: true })).toBe(false);
  expect(screen.getByText('Send').closest('[inert]')).not.toBeNull();
  expect(pressed).not.toHaveBeenCalled();
});

it('a wheel over the part of a tall page that runs past its slot scrolls the box under it', () => {
  const { inner } = mount();
  enter();
  expect(wheel(screen.getByTestId('slot').parentElement!, 250, 150)).toBe(true);
  expect(inner.scrollTop).toBe(150);
});

it('a wheel over something that lies on the page does not scroll the page', () => {
  const { outer, inner } = mount();
  enter();
  expect(wheel(screen.getByTestId('panel'), 250, 150)).toBe(false);
  // An open menu takes the pointer from the whole document, the page with it
  // (said on the page here: happy-dom does not inherit the property).
  outer.parentElement!.style.pointerEvents = 'none';
  expect(wheel(document.documentElement, 250, 150)).toBe(false);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([0, 0]);
});

it('a finger drags the box under it', () => {
  const { inner } = mount();
  enter();
  touch('touchStart', 290);
  expect(touch('touchMove', 230)).toBe(true);
  expect(inner.scrollTop).toBe(60);
  expect(touch('touchMove', 250)).toBe(true);
  expect(inner.scrollTop).toBe(40);
});

it('a drag no box can follow stays the browser\'s to its end', () => {
  const { outer, inner } = mount();
  enter();
  touch('touchStart', 210);
  expect(touch('touchMove', 260)).toBe(false);
  expect(touch('touchMove', 220)).toBe(false);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([0, 0]);
});

it('scroll keys move the page\'s main box, or the one pointed at, and press nothing', () => {
  const { outer, inner } = mount();
  enter();
  expect(key('PageDown')).toBe(true);
  expect(outer.scrollTop).toBe(350);
  key('Home');
  expect(outer.scrollTop).toBe(0);
  const slot = screen.getByTestId('slot');
  fireEvent.pointerDown(slot, { clientX: 50, clientY: 250 });
  slot.focus();
  key('ArrowDown', slot);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([40, 0]);
  expect(key('Enter')).toBe(false);
  expect(pressed).not.toHaveBeenCalled();
});

it('a scroll key on a page taller than its place is left to the inset', () => {
  const { outer } = mount();
  enter();
  const page = outer.parentElement!;
  Object.defineProperty(page, 'scrollHeight', { value: 2000 });
  Object.defineProperty(page, 'clientHeight', { value: 500 });
  expect(key('PageDown')).toBe(false);
  expect(outer.scrollTop).toBe(0);
});

it('a key pressed while something outside the page has the focus stays there', () => {
  const { outer } = mount();
  enter();
  const field = screen.getByLabelText('panel field');
  field.focus();
  expect(key('PageDown', field)).toBe(false);
  expect(key(' ', field)).toBe(false);
  expect(outer.scrollTop).toBe(0);
});

it.each([
  ['before the mode is entered', '/apps/crm/developer/api-console', () => {}],
  ['once it is left', '/apps/crm/developer/api-console', () => { enter(); fireEvent.click(screen.getByText('leave')); }],
  ['on a page the mode designs', '/apps/crm/dashboard/sales', enter],
])('nothing is taken from the browser %s', (_when, path, act) => {
  const { outer, inner } = mount(path);
  act();
  expect(wheel(screen.getByTestId('slot'), 250, 150)).toBe(false);
  expect(key('PageDown')).toBe(false);
  expect([inner.scrollTop, outer.scrollTop]).toEqual([0, 0]);
});
