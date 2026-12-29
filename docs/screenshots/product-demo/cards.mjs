// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Draw what has no window of its own: source code, terminal output, a request and its answer. The text is
// always handed in by the walk that read or received it; this file only sets it in type and photographs it.
//
// A card is drawn once per state. Lines that a state has not reached yet keep their place and stay hidden,
// so the film can print a card line by line without anything moving.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Refusal } from './refusal.mjs';
import { toBox, VIEW } from './screens.mjs';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const css = (sans, mono) => `
  @font-face { font-family: Film; src: url(data:font/woff2;base64,${sans}); font-weight: 100 900; }
  @font-face { font-family: FilmMono; src: url(data:font/woff2;base64,${mono}); }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #12131f; -webkit-font-smoothing: antialiased; }
  .card { background: #12131f; border: 1.5px solid #3a3b6a; border-radius: 14px; overflow: hidden; }
  .bar { height: 52px; display: flex; align-items: center; gap: 10px; padding: 0 22px; background: #171824; border-bottom: 1px solid #2a2a30;
    font: 19px FilmMono, 'Noto Sans CJK SC'; color: #c7cad6; white-space: nowrap; }
  .bar i { width: 13px; height: 13px; border-radius: 50%; background: #3a3b4a; flex: none; }
  .bar span { margin-left: 12px; }
  .bar em { margin-left: auto; font: 500 17px Film, 'Noto Sans CJK SC'; color: #9598ab; }
  .lines { padding: 22px 0 26px; font-family: FilmMono, 'Noto Sans CJK SC'; white-space: pre-wrap; overflow-wrap: anywhere; color: #c7cad6; }
  .l { padding: 0 34px; min-height: 1.55em; line-height: 1.55; border-left: 5px solid transparent; }
  .l.lit { background: rgba(245, 166, 35, 0.15); border-color: #f5a623; color: #f5f6fa; }
  .l.good { background: rgba(26, 156, 110, 0.20); border-color: #1a9c6e; color: #f5f6fa; }
  .l.bad { background: rgba(239, 68, 68, 0.20); border-color: #ef4444; color: #fff; }
  .l.off { visibility: hidden; }
  .str { color: #a5b4fc; } .key { color: #bd84fc; } .fn { color: #f5a623; } .dim { color: #9598ab; } .yes { color: #34d399; } .cmd { color: #f5f6fa; }
`;

/** Colour for TypeScript and JSON: strings, keywords and field types. */
export const code = (line) => line.split(/('[^']*'|"[^"]*")/).map((part, i, all) => {
  if (i % 2) return `<span class="${/^\s*:/.test(all[i + 1]) ? 'key' : 'str'}">${esc(part)}</span>`;
  return esc(part).replace(/\b(export|const)\b/g, '<span class="key">$1</span>').replace(/\bField\.(\w+)/g, 'Field.<span class="fn">$1</span>');
}).join('');
export const plain = esc;
export const dim = (line) => `<span class="dim">${esc(line)}</span>`;

/** `draw(name, { width, font, title, note, lines, glow })`; a line is `{ html, id?, mark?, off? }`. */
export async function openCards({ browser, sans, mono, dir, shots, log }) {
  const page = await browser.newPage({ viewport: { width: VIEW.width, height: 1200 }, deviceScaleFactor: VIEW.scale });
  const [a, b] = [sans, mono].map((f) => readFileSync(f).toString('base64'));
  const draw = async (name, { width, font = 21, title, note = '', lines, glow }) => {
    const body = lines.map(({ html, id, mark = '', off }) => `<div class="l ${mark}${off ? ' off' : ''}"${id ? ` data-id="${id}"` : ''}>${html}</div>`).join('');
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css(a, b)}</style>
      <div class="card" style="width:${width}px"><div class="bar"><i></i><i></i><i></i><span>${esc(title)}</span><em>${esc(note)}</em></div>
      <div class="lines" style="font-size:${font}px">${body}</div></div>`);
    const ready = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').length; });
    if (ready !== 2) throw new Refusal(3, `the card "${name}" was drawn without its fonts`);
    const card = page.locator('.card');
    const { width: w, height: h } = await card.boundingBox();
    if (await card.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.querySelector('.bar').scrollWidth > el.clientWidth + 1)) throw new Refusal(5, `the card "${name}" is wider than ${width} px`);
    const boxes = {};
    for (const el of await page.locator('[data-id]').all()) boxes[await el.getAttribute('data-id')] = toBox(await el.boundingBox());
    const file = join(dir, `${name}.png`);
    await card.screenshot({ path: file });
    shots[name] = { file, boxes, size: [Math.round(w), Math.round(h)], ...(glow && { glow }) };
    log(`  card ${name}`);
  };
  return { draw, close: () => page.close() };
}
