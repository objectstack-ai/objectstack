// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The Studio app's display name (ADR-0084, the 2026-11-26 position amendment):
// a Chinese interface reads 应用搭建 and every other interface App Studio. Only
// display text moved — the app's name, its `/studio` address and every
// identifier stay `studio`.
//
// The served bundle is what is judged here, not the hand-authored pack: a
// translation whose recorded source hash disagrees with the current `en` source
// is replaced by that source on the way out (`withSourceFallback`), so a
// re-translated label whose digest was not re-recorded would serve the English
// name in the Chinese UI while every pack still read correctly.

import { describe, expect, it } from 'vitest';
import { STUDIO_APP } from '../studio.app.js';
import { SetupAppTranslations } from './setup.translation.js';
import { MetadataFormsTranslations } from '../../metadata-translations/index.js';

const CHINESE: Readonly<Record<string, string>> = {
  'zh-CN': '应用搭建',
  'zh-Hant': '應用搭建',
};

describe('Studio app display name', () => {
  it('keeps the identifier and renames only the label', () => {
    expect(STUDIO_APP.name).toBe('studio');
    expect(STUDIO_APP.label).toBe('App Studio');
  });

  it.each(Object.keys(SetupAppTranslations))('serves the ruled name in %s', (locale) => {
    const served = SetupAppTranslations[locale]?.apps?.studio?.label;
    expect(served).toBe(CHINESE[locale] ?? 'App Studio');
  });
});

// The same rename reaches the help prose of App Studio's own forms: a served
// `metadataForms` or `objects` leaf in any locale that names the surface says
// App Studio (a Chinese interface says 应用搭建 and carries no Latin name at
// all). A bare "Studio" is the retired name. `en` is judged too, because it is
// the text every translated leaf falls back to.
const RETIRED_NAME = /(?<!App )\bStudio\b/;

function retiredLeaves(node: unknown, path: string, out: string[]): string[] {
  if (typeof node === 'string') {
    if (RETIRED_NAME.test(node)) out.push(`${path}: ${node}`);
  } else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) retiredLeaves(child, `${path}.${key}`, out);
  }
  return out;
}

describe('App Studio named in served form help', () => {
  it.each(Object.keys(MetadataFormsTranslations))('metadataForms in %s never reads the retired name', (locale) => {
    const served = MetadataFormsTranslations[locale]?.metadataForms;
    expect(served).toBeDefined();
    expect(retiredLeaves(served, 'metadataForms', [])).toEqual([]);
  });

  it.each(Object.keys(SetupAppTranslations))('objects in %s never reads the retired name', (locale) => {
    const served = SetupAppTranslations[locale]?.objects;
    expect(served).toBeDefined();
    expect(retiredLeaves(served, 'objects', [])).toEqual([]);
  });
});
