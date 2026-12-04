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
// Every approval object this package registers is owned here, the two
// engine-owned index tables (sys_approval_approver, sys_approval_token)
// included: their labels reach Setup (the audit log names the object a write
// touched), so leaving them out of the extract showed English in every locale.

import { describe, it, expect } from 'vitest';
import { enObjects } from './en.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';

// Objects the extract config (scripts/i18n-extract.config.ts) imports —
// keep the two lists in sync when adding/moving objects.
const OWNED_OBJECTS = new Set([
  'sys_approval_request',
  'sys_approval_action',
  'sys_approval_delegation',
  'sys_approval_approver',
  'sys_approval_token',
]);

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
});

// The two engine-owned index objects reach Setup by label (the audit log names
// the object a write touched), so every locale carries its own words for them,
// never the English source copied in.
const TRANSLATED_LOCALES: ReadonlyArray<[string, Record<string, any>]> = [
  ['zh-CN', zhCNObjects], ['zh-Hant', zhHantObjects], ['ja-JP', jaJPObjects], ['ko', koObjects],
  ['es-ES', esESObjects], ['fr', frObjects], ['pt-BR', ptBRObjects], ['de', deObjects],
  ['ru', ruObjects], ['ar', arObjects],
];

describe('approval index objects are translated in every locale', () => {
  it.each(TRANSLATED_LOCALES)('%s labels sys_approval_approver and sys_approval_token in its own words', (_locale, objects) => {
    const en = enObjects as Record<string, any>;
    for (const name of ['sys_approval_approver', 'sys_approval_token']) {
      expect(typeof objects[name]?.label).toBe('string');
      expect(objects[name].label).not.toBe(en[name].label);
      expect(objects[name].pluralLabel).not.toBe(en[name].pluralLabel);
    }
  });
});
