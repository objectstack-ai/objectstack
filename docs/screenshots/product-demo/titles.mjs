// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Draw the title text as transparent layers for a 3840 x 2160 frame, and measure every word so the
// compositor can move words one by one. `**…**` in a storyboard line marks the accented words.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Refusal } from './refusal.mjs';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Words as inline boxes; a script without spaces falls back to one box per character. */
function units(line) {
  return line.split('**').flatMap((part, i) => {
    const pieces = /\s/.test(line) ? part.split(/(\s+)/) : [...part];
    return pieces.filter((p) => p !== '').map((p) => (/^\s+$/.test(p) ? ' ' : `<span class="u${i % 2 ? ' accent' : ''}">${esc(p)}</span>`));
  }).join('');
}

const CSS = (font) => `
  @font-face { font-family: Film; src: url('${font}'); font-weight: 100 900; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 3840px; background: transparent; color: #fff; font-family: Film; -webkit-font-smoothing: antialiased; }
  .row { width: 3840px; text-align: center; padding: 40px 0; white-space: nowrap; }
  .u { display: inline-block; padding: 0 4px; }
  .headline { font-size: 136px; font-weight: 700; letter-spacing: -0.035em; line-height: 1.2; }
  .line { font-size: 62px; font-weight: 500; letter-spacing: -0.01em; line-height: 1.3; color: #d6d3e0; }
  .brand { font-size: 400px; font-weight: 800; letter-spacing: -0.055em; line-height: 1.15; }
  .brand .mark { display: inline-block; vertical-align: -0.07em; margin-right: 90px; }
  .brand .mark svg { width: 330px; height: 330px; display: block; }
  .tagline { font-size: 128px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.25; }
  .headline .accent, .tagline .accent { color: #fb923c; }
`;

export async function drawTitles({ browser, scenes, lang, font, icon, dir }) {
  const page = await browser.newPage({ viewport: { width: 3840, height: 1000 }, deviceScaleFactor: 1 });
  const html = join(dir, 'titles.html');
  let n = 0;
  const draw = async (cls, inner) => {
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${CSS(pathToFileURL(font))}</style><div class="row ${cls}">${inner}</div>`);
    await page.goto(pathToFileURL(html).href);
    const loaded = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].some((f) => f.status === 'loaded'); });
    if (!loaded) throw new Refusal(3, `the title font ${font} did not load`);
    const row = page.locator('.row');
    const file = join(dir, `title-${String(n++).padStart(2, '0')}.png`);
    await row.screenshot({ path: file, omitBackground: true });
    const measured = await row.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      overflow: el.scrollWidth > el.clientWidth,
      units: [...el.querySelectorAll('.u')].map((u) => { const r = u.getBoundingClientRect(); return [r.x - 12, r.y, r.width + 24, r.height]; }),
    }));
    const [first, last] = [measured.units[0], measured.units.at(-1)];
    if (measured.overflow || first[0] < 60 || last[0] + last[2] > 3780) throw new Refusal(5, `the title "${inner.replace(/<[^>]+>/g, '')}" is wider than the frame`);
    return { file, height: measured.height, units: measured.units };
  };
  for (const scene of scenes) {
    const text = scene.text[lang];
    if (scene.kind === 'title') {
      const brand = await draw('brand', `<span class="u"><span class="mark">${readFileSync(icon, 'utf8')}</span>${esc(text.brand)}</span>`);
      const tagline = await draw('tagline', units(text.line));
      const top = (2160 - brand.height - tagline.height) / 2 - 30;
      scene.titles = [
        { file: brand.file, units: brand.units, x: 0, y: top, at: 0 },
        { file: tagline.file, units: tagline.units, x: 0, y: top + brand.height - 40, at: 0.35, stagger: 0.05 },
      ];
    } else {
      const headline = await draw('headline', units(text.headline));
      const line = await draw('line', units(text.line));
      scene.titles = [
        { file: headline.file, units: headline.units, x: 0, y: 1722, at: 0.18, stagger: 0.05 },
        { file: line.file, units: line.units, x: 0, y: 1722 + headline.height - 62, at: 0.42, stagger: 0.022 },
      ];
    }
  }
  await page.close();
}
