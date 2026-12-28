// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What every walk through a running app needs: sign in, find a text or a region, photograph a screen.
//
// Every pixel of product UI in a film comes from a screenshot taken here. A text or region that is not
// there is a refusal naming the screen and the label, never a guessed coordinate.

import { join } from 'node:path';
import { Refusal } from './refusal.mjs';

export const VIEW = { width: 1600, height: 900, scale: 3 };

export const WAIT_MS = 30_000;

/** Bounding box as [x, y, width, height] in CSS pixels. */
export const toBox = (b) => [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10);

export const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b[0]));
  const y = Math.min(...boxes.map((b) => b[1]));
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
};

/** A phone, for a film that shows one. Its screens carry their own size. */
export const PHONE = { width: 390, height: 844, scale: 3, touch: true };

/**
 * Sign in as `persona` and give back the page, the finders and the camera. `at(name)` starts a new screen.
 * `view` is the screen that person works on: a computer, unless a film says `PHONE`.
 */
export async function openScreens({ browser, base, app, persona, text, dir, log, shots = {}, view = VIEW }) {
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    deviceScaleFactor: view.scale,
    ...(view.touch ? { isMobile: true, hasTouch: true } : {}),
    locale: text.browserLocale,
    timezoneId: text.timezone,
    reducedMotion: 'reduce',
  });
  const signIn = await context.request.post(`${base}/api/v1/auth/sign-in/email`, { data: persona, headers: { origin: base } });
  if (!signIn.ok()) throw new Refusal(4, `sign-in as ${persona.email} answered ${signIn.status()}: ${await signIn.text()}`);

  const page = await context.newPage();
  const main = page.locator('#console-main-content');
  let screen = 'start';

  const missing = (what) => new Refusal(5, `[${text.id}] screen "${screen}": ${what} is not on ${page.url().replace(base, '')}`);

  const must = async (locator, what) => {
    const first = locator.first();
    await first.waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => { throw missing(what); });
    return first;
  };
  const box = async (locator, what) => {
    const b = await (await must(locator, what)).boundingBox();
    if (!b || b.width < 2 || b.height < 2) throw missing(what);
    if (b.x + b.width <= 0 || b.y + b.height <= 0 || b.x >= view.width || b.y >= view.height) throw missing(`${what} (inside the frame)`);
    return toBox(b);
  };
  /** The box of the text itself, not of the block that holds it. */
  const textBox = async (locator, what) => toBox(await (await must(locator, what)).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }));
  const exact = (label, scope = main) => scope.getByText(label, { exact: true });
  /** The bordered card a text sits in. */
  const card = (label) => exact(label).first()
    .locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " rounded-lg ") and contains(concat(" ", @class, " "), " border ")][1]');

  const settle = async () => {
    await page.waitForLoadState('networkidle', { timeout: WAIT_MS }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#console-main-content .animate-pulse'), null, { timeout: WAIT_MS })
      .catch(() => { throw new Refusal(5, `[${text.id}] screen "${screen}": still loading after ${WAIT_MS / 1000} s`); });
    await page.waitForTimeout(1200);
  };
  const at = (name) => { screen = name; };
  /** `held` leaves the pointer where it is, for a screen in the middle of a drag. */
  const shoot = async (expect, boxes = {}, { held = false } = {}) => {
    for (const label of expect) await must(exact(label, page.locator('body')), `the text "${label}"`);
    if (!held) await page.mouse.move(view.width - 1, view.height - 1);
    const file = join(dir, `${screen}.png`);
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
    shots[screen] = { file, boxes, ...(view === VIEW ? {} : { size: [view.width, view.height] }) };
    log(`  ${text.id} ${screen}: ${page.url().replace(base, '')}`);
  };
  const open = async (path) => {
    await page.goto(`${base}${app}${path}`, { waitUntil: 'domcontentloaded' });
    await settle();
  };
  const tab = (label) => page.getByRole('tab').filter({ hasText: new RegExp(`^\\s*${label}\\s*\\d*\\s*$`) });

  return { context, page, main, shots, at, must, box, textBox, exact, card, missing, settle, shoot, open, tab };
}
