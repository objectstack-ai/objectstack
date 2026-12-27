// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Bundle-ownership guard (#2834 ⑤ / ADR-0029 D8): this package's generated
// object-translation bundles must carry ONLY objects its extract config
// (`scripts/i18n-extract.config.ts`) actually imports. When an object moves to
// another package, its translations move with it — a leftover copy here
// silently DIES on the next `os i18n extract` run, taking curated translations
// with it (the sys_audit_log incident). This test turns that silent loss into a
// red build: an object present in the bundle but not in the ownership list below
// means either (a) the extract config gained an object — add it here — or (b) a
// moved/removed object's keys were left behind — remove them from the bundles
// (or migrate them to the owning package), then keep this list in sync.
//
// The other direction (#44311): an object this package registers and the extract
// config leaves out reads in English in every language, and the bundle cannot
// show that, because it only lists what was extracted. So every object the
// package registers is either in the bundle or named in `NOT_TRANSLATED` with the
// reason nobody reads it. Studio's object pickers and the permission matrix list
// every registered object by its label, so "no page of its own" is no reason.

import { describe, it, expect } from 'vitest';
import { enObjects } from './en.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { securityObjects } from '../manifest.js';

/** Objects this plugin registers that its bundles leave out, each with the reason. Empty today. */
const NOT_TRANSLATED: Readonly<Record<string, string>> = {};

// Read from the manifest, so an object the plugin retires (the four catalog row
// objects, ADR-0131 D3) leaves this list with it.
const REGISTERED = securityObjects.map((o) => o.name);

// Objects the extract config (scripts/i18n-extract.config.ts) imports: every
// object this plugin registers, less the ones left out above.
const OWNED_OBJECTS = new Set(REGISTERED.filter((name) => !(name in NOT_TRANSLATED)));

const LOCALES: ReadonlyArray<readonly [string, unknown]> = [
  ['ar', arObjects], ['de', deObjects], ['es-ES', esESObjects], ['fr', frObjects], ['ja-JP', jaJPObjects],
  ['ko', koObjects], ['pt-BR', ptBRObjects], ['ru', ruObjects], ['zh-CN', zhCNObjects], ['zh-Hant', zhHantObjects],
];

/** Every string leaf under a node, by its slash path. */
const leaves = (node: unknown, path = ''): Map<string, string> =>
  new Map(
    typeof node === 'string'
      ? [[path, node]]
      : Object.entries((node ?? {}) as Record<string, unknown>).flatMap(([k, v]) => [...leaves(v, path ? `${path}/${k}` : k)]),
  );

describe('objects translation bundle ownership (ADR-0029 D8)', () => {
  it('the en bundle contains no objects owned by other packages', () => {
    const strays = Object.keys(enObjects).filter((o) => !OWNED_OBJECTS.has(o));
    expect(
      strays,
      `bundle carries objects this package's extract config does not own: ${strays.join(', ')} — ` +
        'their curated translations would be silently deleted on the next `os i18n extract`. ' +
        'Remove the dead block from the four locale bundles, or add the object to the extract config + this list.',
    ).toEqual([]);
  });

  it('every owned object is present in the bundle (extract config regression)', () => {
    const missing = [...OWNED_OBJECTS].filter((o) => !(o in enObjects));
    expect(
      missing,
      `objects the extract config should emit are missing from the bundle: ${missing.join(', ')} — was an import dropped from scripts/i18n-extract.config.ts?`,
    ).toEqual([]);
  });

  it('every object this package registers is translated, or named as left out with a reason', () => {
    const forgotten = REGISTERED.filter((o) => !(o in enObjects) && !(o in NOT_TRANSLATED));
    expect(
      forgotten,
      `objects with no translation entry in any language: ${forgotten.join(', ')} — ` +
        'add them to scripts/i18n-extract.config.ts, or to NOT_TRANSLATED with the reason nobody reads them.',
    ).toEqual([]);
  });

  it('the left-out list names only objects that exist and are not translated', () => {
    for (const [name, reason] of Object.entries(NOT_TRANSLATED)) {
      expect(REGISTERED, `${name} is no longer registered here — drop its row`).toContain(name);
      expect(name in enObjects, `${name} is translated — drop its row`).toBe(false);
      expect(reason.length, `${name} gives no reason`).toBeGreaterThan(40);
    }
  });
});

describe('sys_audience_binding_suggestion reads in every translated locale', () => {
  const texts = (bundle: unknown) => leaves((bundle as Record<string, unknown>).sys_audience_binding_suggestion);
  const en = texts(enObjects);
  // Words a language spells as English does, and nothing else, may match the source.
  const SAME: Readonly<Record<string, readonly string[]>> = { de: ['fields/status/label'], 'pt-BR': ['fields/status/label'] };

  it.each(LOCALES)('%s', (locale, bundle) => {
    const same = [...texts(bundle)].filter(([path, text]) => en.get(path) === text).map(([path]) => path);
    expect(same).toEqual(SAME[locale] ?? []);
  });
});
