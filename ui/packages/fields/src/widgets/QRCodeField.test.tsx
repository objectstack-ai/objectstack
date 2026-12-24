/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The QR code field draws its code in the browser: the picture carries the
 * value, and a value that cannot be drawn says why.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { en, zh } from '@object-ui/i18n/locales';
import * as qrcode from 'qrcode';
import { QRCodeField } from './QRCodeField';
import { FieldEditWidget } from '../FieldEditWidget';
import { getCellRenderer, getLazyFieldWidget, registerField } from '../index';

const encoder = vi.hoisted(() => {
  type Encoder = typeof import('qrcode');
  const state = {
    /** When set, answers in place of the encoder; `undefined` means the real one. */
    answer: null as null | ((value: string) => Promise<string> | undefined),
    /** The module the widget loads: the real encoder behind `answer`. */
    async module(importOriginal: <T>() => Promise<T>) {
      const real = await importOriginal<Encoder>();
      return {
        ...real,
        toString: (value: string, options: import('qrcode').QRCodeToStringOptions) =>
          state.answer?.(value) ?? real.toString(value, options),
      };
    },
  };
  return state;
});

vi.mock('qrcode', encoder.module);

const VALUE = 'https://shop.example.com/tickets/OS-1?seat=12 B';
const field = { name: 'ticket', type: 'qrcode', label: 'Ticket' } as never;
const text = en.fields.qrCode;

const inLocale = (node: React.ReactNode, language: 'en' | 'zh' = 'en') => (
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    <React.Suspense fallback={null}>{node}</React.Suspense>
  </I18nProvider>
);

/** The show / hide button: named from the pack when editable, by its own words when read-only. */
const showButton = () => screen.findByRole('button', { name: /^Show QR/ });
const showCode = async () => fireEvent.click(await showButton());
const picture = () => screen.queryByRole('img');

/** The SVG an `<img>`'s data URI holds. */
const drawnSvg = async () =>
  decodeURIComponent((await screen.findByRole('img')).getAttribute('src')!.replace(/^data:image\/svg\+xml[^,]*,/, ''));
const svgOf = (value: string) => qrcode.toString(value, { type: 'svg', margin: 1 });

/* ---- What a render asks another origin for ------------------------------- */

const requested: string[] = [];

/** Every URL the document names in a place a browser loads or follows. */
function urlsInDocument(): string[] {
  const urls: string[] = [];
  const fromCss = (css: string | null) => {
    for (const [, url] of (css ?? '').matchAll(/url\(\s*['"]?([^'")]+)/gu)) urls.push(url);
  };
  for (const element of document.querySelectorAll('*')) {
    for (const name of ['src', 'href', 'xlink:href', 'poster', 'data', 'action', 'formaction', 'background', 'ping']) {
      const url = element.getAttribute(name);
      if (url) urls.push(url);
    }
    for (const entry of (element.getAttribute('srcset') ?? '').split(/,\s+/u)) {
      if (entry.trim()) urls.push(entry.trim().split(/\s/u)[0]);
    }
    fromCss(element.getAttribute('style'));
    if (element.tagName.toLowerCase() === 'style') fromCss(element.textContent);
  }
  return urls;
}

const atAnotherOrigin = (url: string) => {
  const target = new URL(url, window.location.href);
  return target.protocol !== 'data:' && target.origin !== window.location.origin;
};

function expectNoOtherOrigin() {
  expect([...requested, ...urlsInDocument()].filter(atAnotherOrigin)).toEqual([]);
}

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return new Response(null, { status: 204 });
  }));
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation((_method: string, url: string | URL) => {
    requested.push(String(url));
  });
  vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {});
  vi.stubGlobal('Image', class {
    set src(url: string) { requested.push(url); }
  });
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string | URL) => { requested.push(String(url)); return true; },
  });
});

afterEach(() => {
  cleanup();
  encoder.answer = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'sendBeacon');
});

/* ---- Every way a host reaches the widget ---------------------------------- */

registerField('qrcode');

const DOORS: ReadonlyArray<[string, React.ComponentType<any>]> = [
  ['the widget itself', QRCodeField],
  ['the registry entry', ComponentRegistry.get('qrcode', 'field') as React.ComponentType<any>],
  ['the lazy form widget', getLazyFieldWidget('qrcode')],
  ['the inline editor', FieldEditWidget as React.ComponentType<any>],
];

const FORMS = DOORS.flatMap(([door, Widget]) =>
  ([['editable', false], ['read-only', true]] as const).map(([form, readonly]) => ({ door, form, Widget, readonly })),
);

describe('QRCodeField draws its code in the browser', () => {
  it.each(FORMS)('$door, $form: the code is drawn in the browser', async ({ Widget, readonly }) => {
    render(inLocale(<Widget value={VALUE} onChange={vi.fn()} field={field} readonly={readonly} />));
    await showButton();
    expectNoOtherOrigin();
    expect(picture()).toBeNull();

    await showCode();
    expectNoOtherOrigin();

    const drawn = await drawnSvg();
    expect(drawn).toBe(await svgOf(VALUE));
    // The picture names nothing to load either.
    expect(drawn).not.toMatch(/\bhref=|url\(|<image|<script/u);
    expectNoOtherOrigin();

    fireEvent.click(screen.getByRole('button', { name: /^Hide QR/ }));
    expect(picture()).toBeNull();
  });

  it('a value that is not a web address, and one in Chinese, are drawn in the browser', async () => {
    for (const value of ['4006381333931', '二维码：票据 12 号']) {
      render(inLocale(<QRCodeField value={value} onChange={vi.fn()} field={field} />));
      await showCode();
      expect(await drawnSvg()).toBe(await svgOf(value));
      expectNoOtherOrigin();
      cleanup();
    }
  });

  it('the picture is the code of the value, and another value has another picture', async () => {
    const { rerender } = render(inLocale(<QRCodeField value="OS-1" onChange={vi.fn()} field={field} />));
    await showCode();
    const first = await drawnSvg();
    expect(first).toBe(await svgOf('OS-1'));
    expect(screen.getByRole('img')).toHaveAccessibleName(text.alt);

    rerender(inLocale(<QRCodeField value="OS-2" onChange={vi.fn()} field={field} />));
    const second = await drawnSvg();
    expect(second).toBe(await svgOf('OS-2'));
    expect(second).not.toBe(first);
  });
});

describe('QRCodeField says why there is no code', () => {
  // The largest code holds 2,331 bytes at the encoder's default error correction.
  it.each([
    ['Latin letters', 'a'.repeat(2331), 'a'],
    ['Chinese, three bytes a character', '码'.repeat(777), '码'],
  ])('%s: the longest value that fits is drawn, one character more is too long', async (_name, longest, more) => {
    const { rerender } = render(inLocale(<QRCodeField value={longest} onChange={vi.fn()} field={field} />));
    await showCode();
    expect(await drawnSvg()).toBe(await svgOf(longest));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    rerender(inLocale(<QRCodeField value={longest + more} onChange={vi.fn()} field={field} />));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text.tooLong));
    expect(picture()).toBeNull();
    expectNoOtherOrigin();
  });

  it('the read-only form says so too, in the language of the page', async () => {
    render(inLocale(<QRCodeField value={'a'.repeat(2332)} onChange={vi.fn()} field={field} readonly />, 'zh'));
    await showCode();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(zh.fields.qrCode.tooLong));
    expect(zh.fields.qrCode.tooLong).not.toBe(text.tooLong);
  });

  it('an encoder that does not load is not called too long, and showing the code again retries', async () => {
    vi.doMock('qrcode', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    // Long enough that a refusal for size would be believable.
    render(inLocale(<QRCodeField value={'a'.repeat(2331)} onChange={vi.fn()} field={field} />));
    await showCode();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text.failed));
    expect(picture()).toBeNull();

    vi.doMock('qrcode', encoder.module);
    fireEvent.click(screen.getByRole('button', { name: text.hide }));
    await showCode();
    expect(await drawnSvg()).toBe(await svgOf('a'.repeat(2331)));
  });

  it('any other refusal to draw is not called too long', async () => {
    encoder.answer = () => Promise.reject(new Error('Invalid data'));
    render(inLocale(<QRCodeField value="OS-1" onChange={vi.fn()} field={field} />));
    await showCode();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text.failed));
  });
});

describe('QRCodeField never shows the code of a value that is gone', () => {
  /** Holds each drawing until the test lets it finish. */
  function holdDrawings() {
    const finish = new Map<string, () => void>();
    encoder.answer = (value) =>
      new Promise((resolve) => finish.set(value, () => resolve(`<svg data-value="${value}"/>`)));
    return {
      started: (value: string) => waitFor(() => expect(finish.has(value)).toBe(true)),
      finish: (value: string) => act(async () => finish.get(value)!()),
    };
  }
  const widget = (value: string) => inLocale(<QRCodeField value={value} onChange={vi.fn()} field={field} />);
  const shown = () => picture()?.getAttribute('src') ?? null;
  const codeOf = (value: string) => expect.stringContaining(encodeURIComponent(`data-value="${value}"`));

  it('a drawing that finishes after the value changed is dropped', async () => {
    const drawings = holdDrawings();
    const { rerender } = render(widget('old'));
    await showCode();
    await drawings.started('old');
    rerender(widget('new'));
    await drawings.started('new');

    await drawings.finish('old');
    expect(shown()).toBeNull();
    await drawings.finish('new');
    expect(shown()).toEqual(codeOf('new'));
  });

  it('a drawing that finishes after the newer one does not replace it', async () => {
    const drawings = holdDrawings();
    const { rerender } = render(widget('old'));
    await showCode();
    await drawings.started('old');
    rerender(widget('new'));
    await drawings.started('new');

    await drawings.finish('new');
    await drawings.finish('old');
    expect(shown()).toEqual(codeOf('new'));
  });

  it('the previous code is gone as soon as the value changes', async () => {
    const drawings = holdDrawings();
    const { rerender } = render(widget('old'));
    await showCode();
    await drawings.started('old');
    await drawings.finish('old');
    expect(shown()).toEqual(codeOf('old'));

    rerender(widget('new'));
    expect(shown()).toBeNull();
    await drawings.started('new');
    await drawings.finish('new');
    expect(shown()).toEqual(codeOf('new'));
  });

  it('a drawing that finishes after the code was hidden shows nothing', async () => {
    const drawings = holdDrawings();
    render(widget('old'));
    await showCode();
    await drawings.started('old');
    fireEvent.click(screen.getByRole('button', { name: text.hide }));
    await drawings.finish('old');
    expect(shown()).toBeNull();
  });
});

describe('the list cell of a QR code field', () => {
  it('shows the value as text, with no picture', () => {
    const Cell = getCellRenderer('qrcode');
    const { container } = render(inLocale(<Cell value={VALUE} field={field} />));
    expect(container).toHaveTextContent(VALUE);
    expect(container.querySelector('img, svg, canvas')).toBeNull();
    expectNoOtherOrigin();
  });
});
