// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CloudConnectionTranslations — i18n bundle owned by this package (ADR-0029 D8).
 *
 * Object label and field translations for the sys_* objects this package's
 * plugins register: `sys_cloud_binding_credential` (`CloudConnectionPlugin`,
 * several replicas only), `sys_unmanaged_copy` (`MarketplaceInstallLocalPlugin`)
 * and `sys_package_record` (that plugin and `SharedPackageStatePlugin`). Loaded by `./contribute.ts`. Regenerate
 * with `os i18n extract` against `scripts/i18n-extract.config.ts`.
 */

import type { TranslationBundle, TranslationData } from '@objectstack/spec/system';
import { withSourceFallback } from '@objectstack/platform-objects/apps';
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
import { zhCNGeneratedSourceHashes } from './zh-CN.source-hashes.generated.js';
import { jaJPGeneratedSourceHashes } from './ja-JP.source-hashes.generated.js';
import { esESGeneratedSourceHashes } from './es-ES.source-hashes.generated.js';
import { zhHantGeneratedSourceHashes } from './zh-Hant.source-hashes.generated.js';
import { arGeneratedSourceHashes } from './ar.source-hashes.generated.js';
import { frGeneratedSourceHashes } from './fr.source-hashes.generated.js';
import { ptBRGeneratedSourceHashes } from './pt-BR.source-hashes.generated.js';
import { ruGeneratedSourceHashes } from './ru.source-hashes.generated.js';
import { deGeneratedSourceHashes } from './de.source-hashes.generated.js';
import { koGeneratedSourceHashes } from './ko.source-hashes.generated.js';

/**
 * The generated companion goes in the 4th slot, so a leaf that is still a copy
 * of an older English source serves the current one (`withSourceFallback`). The
 * 3rd slot judges hand-authored sections, which this set does not have.
 */
const enSource: TranslationData = { objects: enObjects };

export const CloudConnectionTranslations: TranslationBundle = {
  en: enSource,
  'zh-CN': withSourceFallback({ objects: zhCNObjects }, enSource, undefined, zhCNGeneratedSourceHashes),
  'ja-JP': withSourceFallback({ objects: jaJPObjects }, enSource, undefined, jaJPGeneratedSourceHashes),
  'es-ES': withSourceFallback({ objects: esESObjects }, enSource, undefined, esESGeneratedSourceHashes),
  'zh-Hant': withSourceFallback({ objects: zhHantObjects }, enSource, undefined, zhHantGeneratedSourceHashes),
  'ar': withSourceFallback({ objects: arObjects }, enSource, undefined, arGeneratedSourceHashes),
  'fr': withSourceFallback({ objects: frObjects }, enSource, undefined, frGeneratedSourceHashes),
  'pt-BR': withSourceFallback({ objects: ptBRObjects }, enSource, undefined, ptBRGeneratedSourceHashes),
  'ru': withSourceFallback({ objects: ruObjects }, enSource, undefined, ruGeneratedSourceHashes),
  'de': withSourceFallback({ objects: deObjects }, enSource, undefined, deGeneratedSourceHashes),
  'ko': withSourceFallback({ objects: koObjects }, enSource, undefined, koGeneratedSourceHashes),
};
