// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time only config for `os i18n extract` (ADR-0029 D8). Not deployed.
 *
 * This package declares no object of its own: the identity objects it registers
 * are `@objectstack/platform-objects`' and are extracted there. What it owns is
 * the fields it adds to them (`authObjectExtensions` in `src/manifest.ts`), and
 * that is all this config lists. The walk emits an extension's own fields under
 * the target object and nothing else of it, so the two bundles never carry the
 * same key. The `translations` baseline is this package's OWN generated bundles,
 * so re-running `--merge` preserves every hand-translated string. The
 * hand-authored `messages` half of the bundle is not extracted
 * (`src/translations/index.ts`).
 *
 *   os i18n extract packages/plugins/plugin-auth/scripts/i18n-extract.config.ts \
 *     --locales=zh-CN,ja-JP,es-ES,zh-Hant,ar,fr,pt-BR,ru,de,ko --fill=default --objects-only --no-metadata-forms \
 *     --source-hashes \
 *     --out=packages/plugins/plugin-auth/src/translations
 */

import { defineStack, type ObjectStackDefinition } from '@objectstack/spec';
import { authObjectExtensions } from '../src/manifest.js';
import { enObjects } from '../src/translations/en.objects.generated.js';
import { zhCNObjects } from '../src/translations/zh-CN.objects.generated.js';
import { jaJPObjects } from '../src/translations/ja-JP.objects.generated.js';
import { esESObjects } from '../src/translations/es-ES.objects.generated.js';
import { zhHantObjects } from '../src/translations/zh-Hant.objects.generated.js';
import { arObjects } from '../src/translations/ar.objects.generated.js';
import { frObjects } from '../src/translations/fr.objects.generated.js';
import { ptBRObjects } from '../src/translations/pt-BR.objects.generated.js';
import { ruObjects } from '../src/translations/ru.objects.generated.js';
import { deObjects } from '../src/translations/de.objects.generated.js';
import { koObjects } from '../src/translations/ko.objects.generated.js';

// Annotated with the public root-entry type: an un-annotated `export default`
// is emitted as its structural expansion, which names types the package's
// `exports` map cannot reach (TS2883).
const config: ObjectStackDefinition = defineStack({
  objectExtensions: authObjectExtensions as any,
  translations: [
    { en: { objects: enObjects } },
    { 'zh-CN': { objects: zhCNObjects } },
    { 'ja-JP': { objects: jaJPObjects } },
    { 'es-ES': { objects: esESObjects } },
    { 'zh-Hant': { objects: zhHantObjects } },
    { 'ar': { objects: arObjects } },
    { 'fr': { objects: frObjects } },
    { 'pt-BR': { objects: ptBRObjects } },
    { 'ru': { objects: ruObjects } },
    { 'de': { objects: deObjects } },
    { 'ko': { objects: koObjects } },
  ],
});

export default config;
